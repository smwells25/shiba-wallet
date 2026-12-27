// Offline guard for the CI runner (scripts/ci/run.mjs).
//
// The runner preloads this module into every test process it starts in
// OFFLINE mode (via NODE_OPTIONS="--import <this file>", so child processes
// that a suite spawns are guarded too). It makes "offline" a property that
// is enforced rather than hoped for:
//
// 1. Network: globalThis.fetch and net.Socket#connect refuse every
//    destination except loopback addresses and local (unix/pipe) sockets.
//    A suite that is supposed to use fakes therefore cannot silently reach a
//    real endpoint, and a suite that does try gets a clear error instead of
//    a flaky pass or fail that depends on someone else's server.
// 2. Local secrets: anything inside a `.dev-wallet` directory is hidden, as
//    if the directory did not exist. Suites such as check-doge and
//    check-indexer run their live sections only when .dev-wallet/env exists;
//    hiding it makes a developer machine behave like a fresh CI machine, so
//    the offline result is the same everywhere. What is hidden, and how, is
//    described in the section ".dev-wallet" below.
//
// Every refusal is appended as one JSON line to the file named by
// SHIBA_CI_GUARD_LOG (when set), so the runner can report how many network
// attempts and secret reads it blocked for each step. Nothing secret is
// ever written there: only the host name or the hidden path.

import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import workerThreads from 'node:worker_threads';

const LOG = process.env.SHIBA_CI_GUARD_LOG;
// The unpatched functions the guard itself uses, taken before any patch.
const realAppendFileSync = fs.appendFileSync;
const realRealpathNative = fs.realpathSync.native;

function record(kind, target) {
  if (!LOG) return;
  try {
    realAppendFileSync(LOG, `${JSON.stringify({ pid: process.pid, kind, target })}\n`);
  } catch {
    // Logging must never change the behaviour of the guarded process.
  }
}

// --- network -------------------------------------------------------------

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);

function isLoopback(host) {
  if (typeof host !== 'string' || host === '') return true; // Node defaults to localhost
  return LOOPBACK.has(host.toLowerCase()) || host.startsWith('127.');
}

function blockedError(target) {
  const error = new Error(
    `[ci offline guard] network access is disabled in offline mode (attempted: ${target}). ` +
      'Offline suites must use fakes; run the CI runner with --mode live for live checks.',
  );
  error.code = 'SHIBA_CI_OFFLINE';
  return error;
}

const realFetch = globalThis.fetch;
if (typeof realFetch === 'function') {
  globalThis.fetch = function guardedFetch(input, init) {
    let url;
    try {
      url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    } catch {
      return realFetch.call(this, input, init);
    }
    if ((url.protocol === 'http:' || url.protocol === 'https:') && !isLoopback(url.hostname)) {
      record('network', url.hostname);
      return Promise.reject(blockedError(url.hostname));
    }
    return realFetch.call(this, input, init);
  };
}

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(...args) {
  // connect(options[, listener]) | connect(path[, listener]) | connect(port[, host][, listener])
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  let host;
  let isLocalSocket = false;
  if (first !== null && typeof first === 'object') {
    if (typeof first.path === 'string') isLocalSocket = true;
    host = first.host;
  } else if (typeof first === 'string' && !/^\d+$/.test(first)) {
    isLocalSocket = true; // a unix socket or Windows pipe path
  } else if (typeof args[1] === 'string') {
    host = args[1];
  }
  if (!isLocalSocket && !isLoopback(host)) {
    record('network', String(host));
    const error = blockedError(String(host));
    process.nextTick(() => this.destroy(error));
    return this;
  }
  return realConnect.apply(this, args);
};

// --- .dev-wallet ----------------------------------------------------------
//
// A path is hidden when it lies inside a directory named `.dev-wallet`,
// judged twice: by its text once `.` and `..` are resolved, and by its real
// place on disk once every symbolic link on the way is followed (so neither a
// link made elsewhere nor a `..` after a link reaches the folder). Paths may
// be given as strings, `file:` URLs (as strings or URL objects) or Buffers.
//
// Every function of node:fs and node:fs/promises that takes a path refuses a
// hidden one exactly as it refuses a path that does not exist (ENOENT; false
// from exists and existsSync; undefined from statSync and lstatSync with
// throwIfNoEntry: false; nothing done by rm with force: true). That covers
// reading, opening (and with it the read and write streams and file handles,
// which open through fs.open), listing, stat, realpath, readlink, watching,
// and also writing, removing, renaming, linking and copying, at either end,
// so a suite can neither read the folder nor change it. mkdir and mkdtemp
// are left as they are: they can only create a new, empty directory.
//
// Listings leave hidden entries out: readdir (names, Buffers or Dirents,
// recursive or not), the entries of a Dir from opendir, the events of
// fs.watch and fs.promises.watch, and cp, which copies a tree without its
// hidden entries. glob, and the loading of an ES module or CommonJS file,
// read through the functions guarded here, so glob finds nothing hidden and
// a module inside the folder cannot be loaded; the guard's suite
// (check-offline-guard.mjs) checks both, so a Node version that reads them
// another way is noticed.
//
// The functions are replaced on the shared `fs` and `fs.promises` objects
// and then published to `import { ... } from 'node:fs'` and
// 'node:fs/promises' by syncBuiltinESMExports(), so named imports see them
// whether the importing module was loaded before or after this one.
//
// Worker threads get the guard too (see the end of this file).
//
// Not covered, because they are not reachable through these functions:
// programs other than Node started by a suite (a guarded Node child is
// guarded again through NODE_OPTIONS, unless the suite removes the option),
// a function a module took from node:fs before this guard was loaded and
// kept in a variable of its own, and Node's internal bindings.

const HIDDEN = '.dev-wallet';

function toPath(p) {
  if (p instanceof URL) return p.protocol === 'file:' ? fileURLToPath(p) : null;
  if (Buffer.isBuffer(p)) return p.toString();
  if (typeof p === 'string') return p.startsWith('file:') ? fileURLToPath(p) : p;
  return null; // file descriptors and anything else pass through
}

const hasHiddenPart = (p) => p.split(path.sep).includes(HIDDEN);

// The real place of `p` (absolute, not normalised) on disk: the real path of
// its longest existing beginning, followed by the rest as written. Null when
// not even the root resolves.
function realPlace(p) {
  let head = p;
  const tail = [];
  for (;;) {
    try {
      const real = realRealpathNative(head);
      return tail.length === 0 ? real : path.join(real, ...tail);
    } catch {
      const parent = path.dirname(head);
      if (parent === head) return null;
      tail.unshift(path.basename(head));
      head = parent;
    }
  }
}

function isHidden(p) {
  let text;
  try {
    text = toPath(p);
  } catch {
    return false; // not a usable path; the real function reports it
  }
  if (text === null || text === '') return false;
  let absolute = text;
  if (!path.isAbsolute(text)) {
    try {
      absolute = `${process.cwd()}${path.sep}${text}`;
    } catch {
      return true; // the working directory is gone; refuse rather than guess
    }
  }
  if (hasHiddenPart(path.resolve(absolute))) return true;
  const real = realPlace(absolute);
  return real !== null && hasHiddenPart(real);
}

// A listing's entry is hidden when its own name adds a hidden part to the
// listed directory (which is itself not hidden, or the listing was refused).
function isHiddenEntry(base, entry) {
  if (entry === null || entry === undefined) return false;
  if (typeof entry === 'string') return hasHiddenPart(path.resolve(base, entry));
  if (Buffer.isBuffer(entry)) return hasHiddenPart(path.resolve(base, entry.toString()));
  if (typeof entry.name === 'string' || Buffer.isBuffer(entry.name)) {
    return hasHiddenPart(path.resolve(entry.parentPath ?? entry.path ?? base, String(entry.name)));
  }
  return false;
}

function filterListing(base, entries) {
  if (!Array.isArray(entries)) return entries;
  const kept = entries.filter((e) => !isHiddenEntry(base, e));
  if (kept.length !== entries.length) record('dev-wallet-hidden', base);
  return kept;
}

function hiddenError(p, syscall) {
  const shown = toPath(p);
  record('dev-wallet-hidden', shown);
  const error = new Error(`ENOENT: no such file or directory (hidden by the CI offline guard), ${syscall} '${shown}'`);
  error.code = 'ENOENT';
  error.errno = -2;
  error.syscall = syscall;
  error.path = shown;
  return error;
}

// The first hidden path among a call's path arguments, or undefined.
// `paths` lists the positions of the path arguments; for symlink, the
// target (position 0) is a text resolved against the link's directory.
function hiddenArgument(name, args) {
  if (name === 'symlink') {
    if (isHidden(args[1])) return args[1];
    const target = toPath(args[0]);
    const link = toPath(args[1]);
    if (target !== null && link !== null && isHidden(path.resolve(path.dirname(path.resolve(link)), target))) return args[0];
    return undefined;
  }
  for (const i of PATH_ARGUMENTS[name]) if (isHidden(args[i])) return args[i];
  return undefined;
}

// Every function of node:fs that takes a path, with the positions of its
// path arguments; each has a callback form, a Sync form and a form in
// fs.promises (where Node provides one).
const PATH_ARGUMENTS = {
  access: [0],
  appendFile: [0],
  chmod: [0],
  chown: [0],
  copyFile: [0, 1],
  cp: [0, 1],
  lchmod: [0],
  lchown: [0],
  link: [0, 1],
  lstat: [0],
  lutimes: [0],
  open: [0],
  opendir: [0],
  readdir: [0],
  readFile: [0],
  readlink: [0],
  realpath: [0],
  rename: [0, 1],
  rm: [0],
  rmdir: [0],
  stat: [0],
  statfs: [0],
  symlink: [],
  truncate: [0],
  unlink: [0],
  utimes: [0],
  writeFile: [0],
};
const SYSCALL = { readFile: 'open', writeFile: 'open', appendFile: 'open', cp: 'cp', rm: 'rm' };

// What a call on a hidden path gives instead of an error, where a missing
// path gives no error either.
function quietAnswer(name, args) {
  const options = args.find((a) => a !== null && typeof a === 'object' && !Buffer.isBuffer(a) && !(a instanceof URL));
  if ((name === 'stat' || name === 'lstat') && options && options.throwIfNoEntry === false) return { value: undefined };
  if (name === 'rm' && options && options.force === true) return { value: undefined };
  return null;
}

// cp copies a tree through Node's own functions, so its entries are judged
// through cp's own filter, composed with the caller's (whose answer, a
// boolean or for the asynchronous forms a promise of one, is passed on).
function withCpFilter(options) {
  const base = options && typeof options === 'object' ? options : {};
  const userFilter = base.filter;
  const filter = (src, dest) => {
    if (isHidden(src) || isHidden(dest)) {
      record('dev-wallet-hidden', toPath(src));
      return false;
    }
    return userFilter ? userFilter(src, dest) : true;
  };
  return { ...base, filter };
}

function guardCallbackForm(name) {
  const real = fs[name];
  if (typeof real !== 'function') return;
  fs[name] = function (...args) {
    const hidden = hiddenArgument(name, args);
    if (hidden !== undefined) {
      const callback = args[args.length - 1];
      const quiet = quietAnswer(name, args);
      const error = quiet ? null : hiddenError(hidden, SYSCALL[name] ?? name);
      if (quiet) record('dev-wallet-hidden', toPath(hidden));
      if (typeof callback === 'function') process.nextTick(() => (quiet ? callback(null, quiet.value) : callback(error)));
      else if (error) throw error;
      return undefined;
    }
    if (name === 'readdir') {
      const callback = args[args.length - 1];
      if (typeof callback === 'function') {
        const base = path.resolve(toPath(args[0]) ?? '.');
        args[args.length - 1] = (error, entries) => (error ? callback(error) : callback(null, filterListing(base, entries)));
      }
    }
    if (name === 'cp' && args.length >= 3 && typeof args[args.length - 1] === 'function') {
      const callback = args[args.length - 1];
      const options = args.length >= 4 ? args[2] : undefined;
      return real.call(this, args[0], args[1], withCpFilter(options), callback);
    }
    return real.apply(this, args);
  };
}

function guardSyncForm(name) {
  const real = fs[`${name}Sync`];
  if (typeof real !== 'function') return;
  const guarded = function (...args) {
    const hidden = hiddenArgument(name, args);
    if (hidden !== undefined) {
      const quiet = quietAnswer(name, args);
      if (quiet) {
        record('dev-wallet-hidden', toPath(hidden));
        return quiet.value;
      }
      throw hiddenError(hidden, SYSCALL[name] ?? name);
    }
    if (name === 'readdir') return filterListing(path.resolve(toPath(args[0]) ?? '.'), real.apply(this, args));
    if (name === 'cp') return real.call(this, args[0], args[1], withCpFilter(args[2]));
    return real.apply(this, args);
  };
  if (name === 'realpath' && typeof real.native === 'function') {
    const realNative = real.native;
    guarded.native = function (p, ...rest) {
      if (isHidden(p)) throw hiddenError(p, 'realpath');
      return realNative.call(this, p, ...rest);
    };
  }
  fs[`${name}Sync`] = guarded;
}

function guardPromiseForm(name) {
  const real = fs.promises[name];
  if (typeof real !== 'function') return;
  fs.promises[name] = function (...args) {
    const hidden = hiddenArgument(name, args);
    if (hidden !== undefined) {
      const quiet = quietAnswer(name, args);
      if (quiet) {
        record('dev-wallet-hidden', toPath(hidden));
        return Promise.resolve(quiet.value);
      }
      return Promise.reject(hiddenError(hidden, SYSCALL[name] ?? name));
    }
    if (name === 'readdir') {
      const base = path.resolve(toPath(args[0]) ?? '.');
      return real.apply(this, args).then((entries) => filterListing(base, entries));
    }
    if (name === 'cp') return real.call(this, args[0], args[1], withCpFilter(args[2]));
    return real.apply(this, args);
  };
}

const realRealpathCallbackNative = fs.realpath.native;
for (const name of Object.keys(PATH_ARGUMENTS)) {
  guardCallbackForm(name);
  guardSyncForm(name);
  guardPromiseForm(name);
}
// realpath's callback form has a native variant too.
if (typeof realRealpathCallbackNative === 'function') {
  const realNative = realRealpathCallbackNative;
  fs.realpath.native = function (p, ...rest) {
    if (isHidden(p)) {
      const callback = rest[rest.length - 1];
      const error = hiddenError(p, 'realpath');
      if (typeof callback === 'function') process.nextTick(() => callback(error));
      return undefined;
    }
    return realNative.call(this, p, ...rest);
  };
}

const realExistsSync = fs.existsSync;
fs.existsSync = function (p) {
  if (isHidden(p)) {
    record('dev-wallet-hidden', toPath(p));
    return false;
  }
  return realExistsSync.call(this, p);
};

const realExists = fs.exists;
if (typeof realExists === 'function') {
  fs.exists = function (p, callback) {
    if (isHidden(p)) {
      record('dev-wallet-hidden', toPath(p));
      if (typeof callback === 'function') process.nextTick(() => callback(false));
      return undefined;
    }
    return realExists.call(this, p, callback);
  };
}

if (typeof fs.openAsBlob === 'function') {
  const realOpenAsBlob = fs.openAsBlob;
  fs.openAsBlob = function (p, ...rest) {
    if (isHidden(p)) return Promise.reject(hiddenError(p, 'open'));
    return realOpenAsBlob.call(this, p, ...rest);
  };
}

// Watching: a hidden path cannot be watched, and an event about a hidden
// entry of a watched directory is dropped.
const realWatch = fs.watch;
fs.watch = function (p, ...rest) {
  if (isHidden(p)) throw hiddenError(p, 'watch');
  const watcher = realWatch.call(this, p, ...rest);
  const base = path.resolve(toPath(p) ?? '.');
  const realEmit = watcher.emit;
  watcher.emit = function (event, ...details) {
    if (event === 'change' && details[1] !== null && details[1] !== undefined && isHiddenEntry(base, details[1])) {
      record('dev-wallet-hidden', base);
      return false;
    }
    return realEmit.call(this, event, ...details);
  };
  return watcher;
};

const realWatchFile = fs.watchFile;
fs.watchFile = function (p, ...rest) {
  if (isHidden(p)) throw hiddenError(p, 'watch');
  return realWatchFile.call(this, p, ...rest);
};

if (typeof fs.promises.watch === 'function') {
  const realPromisesWatch = fs.promises.watch;
  fs.promises.watch = async function* (p, ...rest) {
    if (isHidden(p)) throw hiddenError(p, 'watch');
    const base = path.resolve(toPath(p) ?? '.');
    for await (const event of realPromisesWatch.call(this, p, ...rest)) {
      if (event && event.filename !== null && event.filename !== undefined && isHiddenEntry(base, event.filename)) {
        record('dev-wallet-hidden', base);
        continue;
      }
      yield event;
    }
  };
}

// The entries of a Dir (opendir) leave hidden entries out, whichever way
// they are read.
if (typeof fs.Dir === 'function') {
  const proto = fs.Dir.prototype;
  const realReadSync = proto.readSync;
  const realRead = proto.read;
  const realEntries = proto.entries;
  const skip = (dir, entry) => {
    if (!isHiddenEntry(dir.path, entry)) return false;
    record('dev-wallet-hidden', dir.path);
    return true;
  };
  proto.readSync = function () {
    let entry;
    do entry = realReadSync.call(this);
    while (entry && skip(this, entry));
    return entry;
  };
  proto.read = function (callback) {
    if (typeof callback === 'function') {
      const next = (error, entry) => {
        if (error || !entry || !skip(this, entry)) return callback(error, entry);
        return realRead.call(this, next);
      };
      return realRead.call(this, next);
    }
    return (async () => {
      let entry;
      do entry = await realRead.call(this);
      while (entry && skip(this, entry));
      return entry;
    })();
  };
  if (typeof realEntries === 'function') {
    proto.entries = async function* () {
      for await (const entry of realEntries.call(this)) if (!skip(this, entry)) yield entry;
    };
    proto[Symbol.asyncIterator] = function () {
      return this.entries();
    };
  }
}

// Worker threads: a module preloaded with --import (which is how the runner
// loads this guard) is not loaded into a worker thread, while one given to
// the worker as --require is. Every worker therefore gets this file as
// --require, once, after whatever options it would have had.
const GUARD_FILE = fileURLToPath(import.meta.url);
const RealWorker = workerThreads.Worker;
workerThreads.Worker = class GuardedWorker extends RealWorker {
  constructor(filename, options = {}) {
    const execArgv = options.execArgv ?? process.execArgv;
    const flag = `--require=${GUARD_FILE}`;
    super(filename, { ...options, execArgv: execArgv.includes(flag) ? execArgv : [...execArgv, flag] });
  }
};

// Make `import { readFileSync } from 'node:fs'` (and friends, the named
// exports of 'node:fs/promises', and `Worker` from 'node:worker_threads') see
// the patched functions too, not only `fs.readFileSync`.
syncBuiltinESMExports();
