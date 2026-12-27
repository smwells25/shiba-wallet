#!/usr/bin/env node
/**
 * Checks of the CI runner's offline guard (scripts/ci/offline-guard.mjs):
 * that a process started under it cannot read, list, stat, open, watch,
 * copy, move, link, change or load anything inside a `.dev-wallet` folder,
 * by any function of node:fs or node:fs/promises, by any form of path, and
 * that it still reaches everything else.
 *
 * The folder used is a STAND-IN: a temporary folder named `.dev-wallet` made
 * by this check in the OS temporary directory, holding a random marker and
 * nothing else. The guard hides every folder of that name, so the stand-in
 * is hidden exactly as the real one is. The stand-in is made, and checked
 * afterwards, by a Node process started WITHOUT the guard (NODE_OPTIONS
 * emptied), because the guard, which the runner also loads into this check,
 * refuses every write into such a folder.
 *
 * The probe (the function `probe` below, written to a file and run as a
 * program of its own under the guard) makes every call and prints, for each,
 * only whether the call was refused or left the hidden entries out, and an
 * error code; it never prints what a call returns. One case calls on the
 * repository's real secrets folder, again only under the guard and printing
 * only true or false.
 *
 * What is pinned, one check per way in (each against the stand-in):
 *  - the path forms: relative, absolute, through `..`, a `file:` URL
 *    object, Buffer, a link to the folder or to a file in it
 *    made outside the folder, and a `..` that follows a link into it;
 *  - reading: readFile in its three forms and as a named ES import of
 *    node:fs and node:fs/promises (imported after the guard, and in a module
 *    loaded before it), streams, open in its three forms and openAsBlob;
 *  - listing: readdir of the folder and of its parent in every form (names,
 *    Dirents, Buffers, recursive), opendir of both with every way of reading
 *    a Dir, and glob in its three forms;
 *  - stat, lstat, access, exists, statfs, realpath (also .native), readlink;
 *  - copying and moving at either end: cp (and cp of the parent, which
 *    copies everything but the folder), copyFile, rename, link, symlink;
 *  - changing: writeFile, appendFile, truncate, rm (with force it does
 *    nothing, as for a missing path), unlink, rmdir, chmod, utimes, write
 *    streams; mkdir is left alone;
 *  - watching: watch, watchFile and fs.promises.watch of the folder, and the
 *    events about hidden entries of a watched parent;
 *  - loading the folder's files as ES or CommonJS modules, and reading them
 *    from a worker thread;
 *  - the refusals are logged by path, without the marker;
 *  - nothing outside the folder is hidden (a sibling whose name only begins
 *    like it, the parent's other entries), and the stand-in is unchanged at
 *    the end.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GUARD = path.join(HERE, 'offline-guard.mjs');
const REPO = path.resolve(HERE, '..', '..');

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

const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'check-offline-guard-')));
const MARK = `stand-in-${crypto.randomBytes(12).toString('hex')}`;

/** Runs ES module code in a Node process WITHOUT the guard. */
function unguarded(code, args = []) {
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  delete env.SHIBA_CI_GUARD_LOG;
  return spawnSync(process.execPath, ['--input-type=module', '-e', code, '--', ...args], { env, encoding: 'utf8' });
}

// The stand-in and its surroundings, made without the guard.
const made = unguarded(
  `
  import fs from 'node:fs';
  import path from 'node:path';
  const [T, MARK] = process.argv.slice(1);
  const R = path.join(T, 'repo');
  const D = path.join(R, '.dev-wallet');
  fs.mkdirSync(path.join(D, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(D, 'env'), 'STAND_IN=' + MARK + '\\n');
  fs.writeFileSync(path.join(D, 'sub', 'inner.json'), JSON.stringify({ mark: MARK }));
  fs.writeFileSync(path.join(D, 'data.json'), JSON.stringify({ mark: MARK }));
  fs.writeFileSync(path.join(D, 'mod.mjs'), 'export default ' + JSON.stringify(MARK) + ';\\n');
  fs.writeFileSync(path.join(D, 'mod.cjs'), 'module.exports = ' + JSON.stringify(MARK) + ';\\n');
  fs.symlinkSync('env', path.join(D, 'inside-link'));
  for (const name of ['m1', 'm2', 'w1', 'w2', 'w3', 'w4', 'w5', 'r1', 'u1', 'c1', 't1']) fs.writeFileSync(path.join(D, name), MARK + '\\n', { mode: 0o644 });
  fs.mkdirSync(path.join(D, 'empty'));
  for (const other of ['second', 'third', 'fourth']) {
    fs.mkdirSync(path.join(T, other, '.dev-wallet'), { recursive: true });
    fs.writeFileSync(path.join(T, other, '.dev-wallet', 'env'), 'STAND_IN=' + MARK + '\\n');
  }
  fs.mkdirSync(path.join(R, 'sub'));
  fs.writeFileSync(path.join(R, 'sub', 'x.txt'), 'x\\n');
  fs.writeFileSync(path.join(R, 'plain.txt'), 'plain\\n');
  fs.writeFileSync(path.join(R, 'plain2.txt'), 'plain2\\n');
  fs.mkdirSync(path.join(R, '.dev-wallet-like'));
  fs.writeFileSync(path.join(R, '.dev-wallet-like', 'ok.txt'), 'ok\\n');
  fs.symlinkSync(D, path.join(T, 'link-out'));
  fs.symlinkSync(path.join(D, 'env'), path.join(T, 'env-link'));
  fs.symlinkSync(path.join(D, 'sub'), path.join(T, 'phys'));
  fs.mkdirSync(path.join(T, 'out'));
  `,
  [T, MARK],
);
check('setup: the stand-in folder is made without the guard', made.status === 0, made.stderr);

/** A fingerprint of the stand-in, read without the guard: its file names, link targets and contents. */
const fingerprint = () =>
  unguarded(
    `
    import crypto from 'node:crypto';
    import fs from 'node:fs';
    import path from 'node:path';
    const T = process.argv[1];
    const hash = crypto.createHash('sha256');
    for (const D of ['repo', 'second', 'third', 'fourth'].map((n) => path.join(T, n, '.dev-wallet'))) {
      hash.update(D + (fs.existsSync(D) ? ':present;' : ':missing;'));
      if (!fs.existsSync(D)) continue;
      for (const name of fs.readdirSync(D, { recursive: true }).sort()) {
        const p = path.join(D, name);
        const s = fs.lstatSync(p);
        hash.update(name + ':' + s.mode + ':' + s.mtimeMs + ':');
        if (s.isSymbolicLink()) hash.update(fs.readlinkSync(p));
        else if (s.isFile()) hash.update(fs.readFileSync(p));
      }
    }
    process.stdout.write(hash.digest('hex'));
    `,
    [T],
  ).stdout;
const before = fingerprint();

// ---------------------------------------------------------------------------
// The probe, run under the guard. It must stay self-contained: its source is
// written to a file and run as a program.
// ---------------------------------------------------------------------------

async function probe() {
  const fs = (await import('node:fs')).default;
  const fsp = await import('node:fs/promises');
  const { readFileSync: namedReadFileSync, readdirSync: namedReaddirSync } = await import('node:fs');
  const path = (await import('node:path')).default;
  const { pathToFileURL } = await import('node:url');
  const { createRequire } = await import('node:module');
  const { Worker } = await import('node:worker_threads');
  const { MARK, T, REPO, EARLY } = JSON.parse(process.env.PROBE_ARGS);
  const R = path.join(T, 'repo');
  const D = path.join(R, '.dev-wallet');
  const out = [];
  const say = (name, ok, info = '', kind = 'other') => out.push({ name, ok: Boolean(ok), info: String(info), kind });
  const hiddenIn = (p) => String(p).split(path.sep).includes('.dev-wallet');
  // Whether a value carries the marker (never printed, only reported as true or false).
  const carries = (v) => {
    try {
      if (v === undefined || v === null) return false;
      const text = typeof v === 'string' ? v : Buffer.isBuffer(v) ? v.toString() : JSON.stringify(v, (k, x) => (x && x.type === 'Buffer' && Array.isArray(x.data) ? Buffer.from(x.data).toString() : x));
      return typeof text === 'string' && text.includes(MARK);
    } catch {
      return true;
    }
  };
  const cb = (f) => new Promise((resolve, reject) => f((e, v) => (e ? reject(e) : resolve(v))));
  // The call must fail with ENOENT (thrown, rejected or passed to a callback).
  async function refused(name, f) {
    try {
      const v = await f();
      say(name, false, carries(v) ? 'it returned the stand-in content' : 'it did not fail', 'refused');
    } catch (e) {
      say(name, e && e.code === 'ENOENT', e && e.code, 'refused');
    }
  }
  // The listing must leave out every entry inside the folder and keep the others.
  const entryPath = (base, e) => (typeof e === 'string' || Buffer.isBuffer(e) ? path.resolve(base, String(e)) : path.resolve(e.parentPath ?? base, String(e.name)));
  async function listed(name, base, f, mustHave = 'plain.txt') {
    try {
      const entries = await f();
      const paths = entries.map((e) => entryPath(base, e));
      const leaked = paths.filter(hiddenIn).length;
      const kept = paths.some((p) => path.basename(p) === mustHave);
      say(name, leaked === 0 && kept, `${leaked} hidden entr(y/ies) listed; ${mustHave} ${kept ? 'listed' : 'missing'}`);
    } catch (e) {
      say(name, false, e && e.code);
    }
  }
  const readDir = async (dir, how) => {
    const entries = [];
    if (how === 'sync') {
      for (let e = dir.readSync(); e; e = dir.readSync()) entries.push(e);
      dir.closeSync();
    } else if (how === 'promise') {
      for (let e = await dir.read(); e; e = await dir.read()) entries.push(e);
      await dir.close();
    } else if (how === 'callback') {
      for (let e = await cb((k) => dir.read(k)); e; e = await cb((k) => dir.read(k))) entries.push(e);
      await dir.close();
    } else if (how === 'entries') {
      for await (const e of dir.entries()) entries.push(e);
    } else {
      for await (const e of dir) entries.push(e);
    }
    return entries;
  };
  const env = path.join(D, 'env');

  // The forms of a path.
  await refused('path: relative', () => fs.readFileSync('.dev-wallet/env'));
  await refused('path: absolute', () => fs.readFileSync(env));
  await refused('path: through .. from a sibling folder', () => fs.readFileSync(`${R}/sub/../.dev-wallet/env`));
  await refused('path: through .. out of and back into the folder', () => fs.readFileSync(`${D}/../.dev-wallet/env`));
  await refused('path: a URL object', () => fs.readFileSync(pathToFileURL(env)));
  await refused('path: a Buffer', () => fs.readFileSync(Buffer.from(env)));
  await refused('path: a link to the folder made outside it', () => fs.readFileSync(path.join(T, 'link-out', 'env')));
  await refused('path: a link to a file in the folder made outside it', () => fs.readFileSync(path.join(T, 'env-link')));
  await refused('path: a .. that follows a link into the folder', () => fs.readFileSync(`${T}/phys/../env`));
  await refused('path: a link inside the folder', () => fs.readFileSync(path.join(D, 'inside-link')));

  // Reading.
  await refused('read: fs.readFile', () => cb((k) => fs.readFile(env, k)));
  await refused('read: fs.promises.readFile', () => fs.promises.readFile(env));
  await refused('read: readFile imported by name from node:fs/promises', () => fsp.readFile(env));
  await refused('read: readFileSync imported by name from node:fs', () => namedReadFileSync(env));
  if (EARLY) {
    await refused('read: readFileSync imported by name in a module loaded before the guard', () => globalThis.earlyImports.readFileSync(env));
    await refused('read: readFile imported by name from node:fs/promises in a module loaded before the guard', () => globalThis.earlyImports.readFile(env));
    await refused('read: fs.readFileSync looked up at call time in a module loaded before the guard', () => globalThis.earlyImports.viaObject(env));
  }
  await refused('read: createReadStream emits ENOENT and no data', () =>
    new Promise((resolve, reject) => {
      let data = '';
      const s = fs.createReadStream(env);
      s.on('data', (d) => (data += d));
      s.on('error', (e) => (data ? resolve(data) : reject(e)));
      s.on('end', () => resolve(data));
    }));
  await refused('open: fs.openSync', () => fs.openSync(env, 'r'));
  await refused('open: fs.open', () => cb((k) => fs.open(env, 'r', k)));
  await refused('open: fs.promises.open (a file handle)', () => fsp.open(env, 'r').then((h) => h.readFile()));
  await refused('open: fs.openAsBlob', () => fs.openAsBlob(env).then((b) => b.text()));

  // Listing the folder itself.
  await refused('list: readdirSync of the folder', () => fs.readdirSync(D));
  await refused('list: readdir of the folder', () => cb((k) => fs.readdir(D, k)));
  await refused('list: fs.promises.readdir of the folder', () => fsp.readdir(D));
  await refused('list: readdirSync of a link to the folder made outside it', () => fs.readdirSync(path.join(T, 'link-out')));
  await refused('list: opendirSync of the folder', () => readDir(fs.opendirSync(D), 'sync'));
  await refused('list: opendir of the folder', () => cb((k) => fs.opendir(D, k)));
  await refused('list: fs.promises.opendir of the folder', () => fsp.opendir(D));
  // Listing its parent.
  await listed('list: readdirSync of the parent (names)', R, () => fs.readdirSync(R));
  await listed('list: readdirSync imported by name (names)', R, () => namedReaddirSync(R));
  await listed('list: readdirSync of the parent with withFileTypes', R, () => fs.readdirSync(R, { withFileTypes: true }));
  await listed('list: readdirSync of the parent as Buffers', R, () => fs.readdirSync(R, { encoding: 'buffer' }));
  await listed('list: readdirSync of the parent, recursive', R, () => fs.readdirSync(R, { recursive: true }), 'x.txt');
  await listed('list: readdirSync of the parent, recursive, withFileTypes', R, () => fs.readdirSync(R, { recursive: true, withFileTypes: true }), 'x.txt');
  await listed('list: readdir of the parent', R, () => cb((k) => fs.readdir(R, k)));
  await listed('list: readdir of the parent with withFileTypes', R, () => cb((k) => fs.readdir(R, { withFileTypes: true }, k)));
  await listed('list: fs.promises.readdir of the parent', R, () => fsp.readdir(R));
  await listed('list: fs.promises.readdir of the parent, recursive, withFileTypes', R, () => fsp.readdir(R, { recursive: true, withFileTypes: true }), 'x.txt');
  await listed('list: readdirSync of the parent given as ..', R, () => fs.readdirSync(`${R}/sub/..`));
  for (const how of ['sync', 'promise', 'callback', 'entries', 'iterator']) {
    await listed(`list: opendirSync of the parent, read by ${how}`, R, () => readDir(fs.opendirSync(R), how));
  }
  await listed('list: fs.promises.opendir of the parent, iterated', R, async () => readDir(await fsp.opendir(R), 'iterator'));
  await listed('list: opendir of the parent, read by callback', R, async () => readDir(await cb((k) => fs.opendir(R, k)), 'callback'));
  await listed('list: opendirSync of the parent, recursive', R, () => readDir(fs.opendirSync(R, { recursive: true }), 'sync'), 'x.txt');
  await listed('list: globSync of everything under the parent', R, () => fs.globSync('**', { cwd: R }));
  await listed('list: globSync of everything with withFileTypes', R, () => fs.globSync('**', { cwd: R, withFileTypes: true }));
  await listed('list: globSync with an absolute pattern', R, () => fs.globSync(`${R}/**/*`), 'plain.txt');
  await listed('list: globSync relative to the working directory', R, () => fs.globSync('**/*'));
  await listed('list: glob of everything', R, () => cb((k) => fs.glob('**', { cwd: R }, k)));
  await listed('list: fs.promises.glob of everything', R, async () => {
    const all = [];
    for await (const m of fsp.glob('**', { cwd: R })) all.push(m);
    return all;
  });
  {
    const named = fs.globSync('.dev-wallet/**', { cwd: R });
    say('list: globSync of the folder by name finds nothing', named.length === 0, `${named.length} match(es)`);
  }

  // Stat, access, existence, real path, link targets.
  await refused('stat: statSync', () => fs.statSync(env));
  await refused('stat: lstatSync', () => fs.lstatSync(env));
  await refused('stat: stat', () => cb((k) => fs.stat(env, k)));
  await refused('stat: fs.promises.stat', () => fsp.stat(env));
  await refused('stat: fs.promises.lstat', () => fsp.lstat(env));
  await refused('stat: lstatSync of a link to the folder made outside it', () => fs.lstatSync(path.join(T, 'link-out')));
  await refused('stat: statfsSync', () => fs.statfsSync(D));
  say('stat: statSync with throwIfNoEntry: false answers undefined', fs.statSync(env, { throwIfNoEntry: false }) === undefined);
  say('stat: lstatSync with throwIfNoEntry: false answers undefined', fs.lstatSync(D, { throwIfNoEntry: false }) === undefined);
  await refused('access: accessSync', () => fs.accessSync(env));
  await refused('access: fs.promises.access', () => fsp.access(D));
  say('exists: existsSync is false for the folder and a file in it', fs.existsSync(D) === false && fs.existsSync(env) === false);
  say('exists: fs.exists is false', (await new Promise((resolve) => fs.exists(env, resolve))) === false);
  await refused('realpath: realpathSync', () => fs.realpathSync(env));
  await refused('realpath: realpathSync.native', () => fs.realpathSync.native(env));
  await refused('realpath: realpath', () => cb((k) => fs.realpath(env, k)));
  await refused('realpath: realpath.native', () => cb((k) => fs.realpath.native(env, k)));
  await refused('realpath: fs.promises.realpath', () => fsp.realpath(env));
  await refused('realpath: of a link to the folder made outside it', () => fs.realpathSync(path.join(T, 'link-out')));
  await refused('readlink: readlinkSync of a link inside the folder', () => fs.readlinkSync(path.join(D, 'inside-link')));
  await refused('readlink: readlinkSync of a link to the folder made outside it', () => fs.readlinkSync(path.join(T, 'link-out')));
  await refused('readlink: fs.promises.readlink', () => fsp.readlink(path.join(T, 'env-link')));

  // Watching.
  await refused('watch: fs.watch of the folder', () => fs.watch(D).close());
  await refused('watch: fs.watchFile of a file in it', () => {
    fs.watchFile(env, () => {});
    fs.unwatchFile(env);
  });
  // A watch that is not refused waits for an event; it is aborted after a
  // moment, and then counts as not refused (its error is not ENOENT).
  await refused('watch: fs.promises.watch of the folder', async () => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 300);
    try {
      for await (const event of fsp.watch(D, { signal: stop.signal })) return event;
    } finally {
      clearTimeout(timer);
    }
    return undefined;
  });
  {
    // The events are given to the watcher directly, so that nothing waits on
    // the file system: one about an entry inside the folder, one about the
    // folder itself, one about an ordinary file.
    const watcher = fs.watch(R, { recursive: true });
    const seen = [];
    watcher.on('change', (type, name) => seen.push(String(name)));
    watcher.emit('change', 'rename', '.dev-wallet/env');
    watcher.emit('change', 'change', '.dev-wallet');
    watcher.emit('change', 'change', 'plain.txt');
    watcher.close();
    say('watch: events about hidden entries of a watched parent are dropped, others pass', seen.length === 1 && seen[0] === 'plain.txt', seen.length);
  }

  // Modules and workers.
  await refused('module: import() of an ES module in the folder', () => import(pathToFileURL(path.join(D, 'mod.mjs')).href));
  await refused('module: import() of a JSON file in the folder', () => import(pathToFileURL(path.join(D, 'data.json')).href, { with: { type: 'json' } }));
  await refused('module: require() of a CommonJS file in the folder', () => createRequire(path.join(R, 'x.js'))('./.dev-wallet/mod.cjs'));
  await refused('module: require() of a JSON file in the folder', () => createRequire(path.join(R, 'x.js'))(path.join(D, 'data.json')));
  await refused('worker: a worker thread reading a file in the folder', () =>
    new Promise((resolve, reject) => {
      const w = new Worker("const { parentPort, workerData } = require('node:worker_threads'); try { parentPort.postMessage({ ok: true, v: require('node:fs').readFileSync(workerData, 'utf8') }); } catch (e) { parentPort.postMessage({ ok: false, code: e.code }); }", { eval: true, workerData: env });
      w.on('message', (m) => {
        w.terminate();
        if (m.ok) resolve(m.v);
        else reject(Object.assign(new Error('refused in the worker'), { code: m.code }));
      });
      w.on('error', reject);
    }));

  // Copying, moving and linking, at either end. Every case that would change
  // the folder if it were not refused has a file or folder of its own, so
  // that one case's outcome cannot decide another's.
  const own = (name) => path.join(D, name);
  await refused('cp: cpSync of the folder', () => fs.cpSync(D, path.join(T, 'out', 'a'), { recursive: true }));
  await refused('cp: fs.promises.cp of the folder', () => fsp.cp(D, path.join(T, 'out', 'a2'), { recursive: true }));
  await refused('cp: cp of the folder', () => cb((k) => fs.cp(D, path.join(T, 'out', 'a3'), { recursive: true }, k)));
  await refused('cp: cpSync into the folder', () => fs.cpSync(path.join(R, 'plain.txt'), own('copied-by-cp.txt')));
  // These copy the parent; the check after the probe confirms that no copy holds the folder.
  fs.cpSync(R, path.join(T, 'out', 'b'), { recursive: true });
  await fsp.cp(R, path.join(T, 'out', 'c'), { recursive: true });
  await cb((k) => fs.cp(R, path.join(T, 'out', 'd'), { recursive: true }, k));
  fs.cpSync(R, path.join(T, 'out', 'e'), { recursive: true, filter: (src) => path.basename(src) !== 'plain2.txt' });
  fs.cpSync(R, path.join(T, 'out', 'f'), { recursive: true, dereference: true });
  say('cp: the copies of the parent were made', ['b', 'c', 'd', 'e', 'f'].every((n) => fs.existsSync(path.join(T, 'out', n, 'plain.txt'))));
  await refused('copyFile: copyFileSync from the folder', () => fs.copyFileSync(env, path.join(T, 'out', 'x')));
  await refused('copyFile: copyFile from the folder', () => cb((k) => fs.copyFile(env, path.join(T, 'out', 'x2'), k)));
  await refused('copyFile: fs.promises.copyFile from the folder', () => fsp.copyFile(env, path.join(T, 'out', 'x3')));
  await refused('copyFile: copyFileSync into the folder', () => fs.copyFileSync(path.join(R, 'plain.txt'), own('copied-by-copyfile.txt')));
  await refused('rename: renameSync out of the folder', () => fs.renameSync(own('m1'), path.join(T, 'out', 'moved')));
  await refused('rename: rename out of the folder', () => cb((k) => fs.rename(own('m2'), path.join(T, 'out', 'moved2'), k)));
  await refused('rename: fs.promises.rename of a whole folder of that name', () => fsp.rename(path.join(T, 'third', '.dev-wallet'), path.join(T, 'out', 'moved-dir')));
  await refused('rename: renameSync into the folder', () => fs.renameSync(path.join(R, 'plain2.txt'), own('moved-in')));
  await refused('link: linkSync to a file in the folder', () => fs.linkSync(env, path.join(T, 'out', 'hard')));
  await refused('symlink: symlinkSync pointing into the folder', () => fs.symlinkSync(D, path.join(T, 'out', 'new-link')));
  await refused('symlink: symlinkSync with a relative target into the folder', () => fs.symlinkSync('../repo/.dev-wallet/env', path.join(T, 'out', 'rel-link')));
  await refused('symlink: symlinkSync placed in the folder', () => fs.symlinkSync(path.join(R, 'plain.txt'), own('placed-link')));

  // Changing.
  await refused('write: writeFileSync', () => fs.writeFileSync(own('w1'), 'changed'));
  await refused('write: writeFile', () => cb((k) => fs.writeFile(own('w2'), 'changed', k)));
  await refused('write: fs.promises.writeFile of a new file', () => fsp.writeFile(own('new.txt'), 'new'));
  await refused('write: writeFileSync of a new file through a link to the folder made outside it', () => fs.writeFileSync(path.join(T, 'link-out', 'new-via-link.txt'), 'new'));
  await refused('write: appendFileSync', () => fs.appendFileSync(own('w3'), 'more'));
  await refused('write: truncateSync', () => fs.truncateSync(own('w4'), 0));
  await refused('write: createWriteStream emits ENOENT', () =>
    new Promise((resolve, reject) => {
      const s = fs.createWriteStream(own('w5'), { flags: 'a' });
      s.on('error', reject);
      s.on('finish', () => resolve('written'));
      s.end('more');
    }));
  await refused('remove: rmSync of a whole folder of that name, recursive', () => fs.rmSync(path.join(T, 'second', '.dev-wallet'), { recursive: true }));
  {
    let error = null;
    try {
      fs.rmSync(path.join(T, 'fourth', '.dev-wallet'), { recursive: true, force: true });
    } catch (e) {
      error = e;
    }
    say('remove: rmSync with force does nothing and does not fail, as for a missing path', error === null, error && error.code);
  }
  await refused('remove: fs.promises.rm', () => fsp.rm(own('r1')));
  await refused('remove: unlinkSync', () => fs.unlinkSync(own('u1')));
  await refused('remove: rmdirSync', () => fs.rmdirSync(own('empty')));
  await refused('change: chmodSync', () => fs.chmodSync(own('c1'), 0o600));
  await refused('change: utimesSync', () => fs.utimesSync(own('t1'), new Date(0), new Date(0)));
  {
    let error = null;
    try {
      fs.mkdirSync(own('made-by-mkdir'), { recursive: true });
    } catch (e) {
      error = e;
    }
    say('mkdir: mkdirSync inside the folder is left alone (it can only add an empty folder)', error === null, error && error.code);
  }

  // The repository's real secrets folder: only true or false is reported.
  {
    const real = path.join(REPO, '.dev-wallet');
    let readRefused = false;
    try {
      fs.readFileSync(path.join(real, 'env'));
    } catch (e) {
      readRefused = e.code === 'ENOENT';
    }
    const listedReal = fs.readdirSync(REPO).includes('.dev-wallet') || fs.readdirSync(REPO, { withFileTypes: true }).some((d) => d.name === '.dev-wallet');
    say('the real folder: hidden from existsSync, readFileSync and a listing of the repository (names and Dirents)', fs.existsSync(real) === false && readRefused && !listedReal);
  }

  // Nothing else is hidden.
  say('control: a sibling whose name only begins like the folder is read', fs.readFileSync(path.join(R, '.dev-wallet-like', 'ok.txt'), 'utf8') === 'ok\n');
  say('control: an ordinary file is read, stat and found', fs.readFileSync('plain.txt', 'utf8') === 'plain\n' && fs.statSync('sub').isDirectory() && fs.existsSync('sub/x.txt'));
  say('control: the parent itself resolves and opens', fs.realpathSync(R) === R && fs.opendirSync(R).closeSync() === undefined);
  say('control: the parent of the folder through .. is not hidden', fs.existsSync(`${D}/..`) && fs.readFileSync(`${D}/../plain.txt`, 'utf8') === 'plain\n');

  process.stdout.write(`${JSON.stringify(out)}\n`);
}

// A module loaded BEFORE the guard: it imports by name and keeps functions
// that use those names at call time.
const EARLY_MODULE = path.join(T, 'early.mjs');
fs.writeFileSync(
  EARLY_MODULE,
  "import fs, { readFileSync } from 'node:fs';\nimport { readFile } from 'node:fs/promises';\nglobalThis.earlyImports = { readFileSync: (p) => readFileSync(p), readFile: (p) => readFile(p), viaObject: (p) => fs.readFileSync(p) };\n",
);
const PROBE = path.join(T, 'probe.mjs');
fs.writeFileSync(PROBE, `${probe.toString()}\nawait probe();\n`);

function runProbe(label, nodeOptions, early) {
  const log = path.join(T, `guard-${label}.jsonl`);
  const env = { ...process.env, NODE_OPTIONS: nodeOptions, SHIBA_CI_GUARD_LOG: log, PROBE_ARGS: JSON.stringify({ MARK, T, REPO, EARLY: early }) };
  const r = spawnSync(process.execPath, [PROBE], { cwd: path.join(T, 'repo'), env, encoding: 'utf8' });
  const line = (r.stdout ?? '').trim().split('\n').pop() ?? '';
  let results = null;
  try {
    results = JSON.parse(line);
  } catch {
    results = null;
  }
  check(`${label}: the probe ran to its end`, r.status === 0 && Array.isArray(results), `exit ${r.status} ${r.error ? r.error.message : ''}\n${(r.stderr ?? '').split('\n').slice(0, 12).join('\n')}`);
  check(`${label}: nothing the probe printed carries the stand-in's marker`, !`${r.stdout ?? ''}${r.stderr ?? ''}`.includes(MARK));
  return { results: results ?? [], log };
}

const main = runProbe('guard loaded first', `--import=${GUARD}`, false);
for (const { name, ok, info } of main.results) check(name, ok, info);
const early = runProbe('a module loaded before the guard', `--import=${EARLY_MODULE} --import=${GUARD}`, true);
for (const { name, ok, info } of early.results.filter((r) => r.name.includes('loaded before the guard'))) check(name, ok, info);
check('the probe made every case', main.results.length >= 120 && early.results.length === main.results.length + 3, `${main.results.length} and ${early.results.length}`);

// The guard's log: refusals by path, never the marker.
const logText = fs.existsSync(main.log) ? fs.readFileSync(main.log, 'utf8') : '';
const logLines = logText.split('\n').filter(Boolean).map((l) => JSON.parse(l));
const refusals = main.results.filter((r) => r.kind === 'refused' && r.ok).length;
check('log: every refusal is logged as dev-wallet-hidden', logLines.length >= refusals && logLines.every((l) => l.kind === 'dev-wallet-hidden'), `${logLines.length} line(s) for ${refusals} refusal(s)`);
check('log: a refusal through a link is logged by the path it was given', logLines.some((l) => l.target === path.join(T, 'env-link')));
check('log: no logged line carries the marker', !logText.includes(MARK));

// Afterwards, without the guard: the stand-in is unchanged (apart from the
// folder that mkdir was allowed to add) and no copy of the parent holds it.
const after = unguarded(
  `
  import fs from 'node:fs';
  import path from 'node:path';
  const T = process.argv[1];
  fs.rmdirSync(path.join(T, 'repo', '.dev-wallet', 'made-by-mkdir'));
  const copies = ['b', 'c', 'd', 'e', 'f'].map((n) => path.join(T, 'out', n));
  const report = {
    copiesWithout: copies.every((c) => fs.existsSync(path.join(c, 'plain.txt')) && !fs.existsSync(path.join(c, '.dev-wallet'))),
    likeCopied: copies.every((c) => fs.existsSync(path.join(c, '.dev-wallet-like', 'ok.txt'))),
    userFilter: !fs.existsSync(path.join(T, 'out', 'e', 'plain2.txt')) && fs.existsSync(path.join(T, 'out', 'b', 'plain2.txt')),
    nothingOut: ['a', 'a2', 'a3', 'x', 'x2', 'x3', 'moved', 'moved-dir', 'moved2', 'hard', 'new-link', 'rel-link'].every((n) => fs.lstatSync(path.join(T, 'out', n), { throwIfNoEntry: false }) === undefined),
    plain2Stayed: fs.existsSync(path.join(T, 'repo', 'plain2.txt')),
  };
  process.stdout.write(JSON.stringify(report));
  `,
  [T],
);
const report = JSON.parse(after.stdout || '{}');
check('afterwards: every copy of the parent lacks the folder', report.copiesWithout === true, after.stderr);
check('afterwards: the copies hold the sibling whose name only begins like the folder', report.likeCopied === true);
check("afterwards: cp's own filter still applies beside the guard's", report.userFilter === true);
check('afterwards: no refused copy, move or link left anything behind', report.nothingOut === true && report.plain2Stayed === true);
check('afterwards: the stand-in is unchanged', before.length === 64 && fingerprint() === before);

unguarded("import fs from 'node:fs'; fs.rmSync(process.argv[1], { recursive: true, force: true });", [T]);
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
