// The macOS sandbox profile of slice p32-5c (see README.md in this folder).
// Plain Node, no third-party code: the runner writes one profile per sandboxed
// process with this function, and the offline check tests what it writes.
//
// The file rules are those of the p32-5b profiles (gen-profiles.sh, kept with
// .local/p32/x402-ref/REPEAT.md, which is git-ignored): reads are denied under
// /Users, /Volumes, /private/tmp, /private/var/folders, /private/var/root,
// /Library/Keychains and /private/var/db, except inside the run folder and the
// Node installation; writes only inside the run folder; programs only from the
// Node installation and the run folder; no Mach lookups and no Apple events.
//
// The network rules are narrower than p32-5b's "run-local" profile, which
// allowed every port of this Mac: here each process may accept connections on
// its own port only and connect out to the named ports of this run only. No
// Unix socket is allowed, so there is no DNS either.
//
// Limits, so that nobody relies on more than was measured. In p32-5b:
// sandbox-exec accepts only "*" or "localhost" as the host, and "localhost"
// matches every address of this Mac (not only 127.0.0.1); and under a profile
// naming every port, a process could listen on 0.0.0.0. In this slice's probe
// (run.mjs, every run): with one port named, listening on another port is
// refused (EPERM), but listening on 0.0.0.0 at the named port is allowed. The
// wrappers therefore bind 127.0.0.1 themselves, and the runner records lsof's
// lines while they run. That a named port is enforced is proved by the probe
// before each run, not taken on trust.
//
// Since slice p32-5d a profile can also deny reading named files and folders
// (`denyRead`): the runner names the key file and the node-address file
// there, wherever they lie, also inside the run folder, so that no sandboxed
// process can read them. The deny lines come after the allow lines, and that
// they take effect is proved by the probe (it tries to read each one), not
// taken on trust.

import path from 'node:path';

const DENIED_READ_TREES = ['/Users', '/Volumes', '/private/tmp', '/private/var/folders', '/private/var/root', '/Library/Keychains', '/private/var/db'];

/** Every ancestor folder of an absolute path, nearest first, without "/". */
function ancestors(p) {
  const out = [];
  let dir = path.dirname(p);
  while (dir !== '/' && dir !== '.') {
    out.push(dir);
    dir = path.dirname(dir);
  }
  return out;
}

function port(value, what) {
  if (!Number.isInteger(value) || value < 1024 || value > 65535) throw new Error(`The profile needs ${what} as a port number from 1024 to 65535.`);
  return value;
}

const quoted = (p) => {
  if (!path.isAbsolute(p) || /["\\\n]/.test(p)) throw new Error(`The profile takes absolute paths without quotes or backslashes, not ${JSON.stringify(p)}.`);
  return `"${p}"`;
};

/**
 * Writes a sandbox-exec profile.
 *
 * @param {object} options
 * @param {string} options.runDir the run folder (absolute, outside /Users)
 * @param {string} options.nodeDir the Node installation (absolute)
 * @param {number | null} options.listenPort the one port this process may accept connections on, or null for none
 * @param {number[]} options.connectPorts the ports this process may connect to (on this Mac only)
 * @param {string} options.label one line naming the process, written as a comment
 * @param {string[]} [options.denyRead] absolute paths of files or folders no read may reach, also inside the run folder
 */
export function sandboxProfile({ runDir, nodeDir, listenPort = null, connectPorts = [], label, denyRead = [] }) {
  if (typeof runDir !== 'string' || !path.isAbsolute(runDir)) throw new Error('The profile needs the run folder as an absolute path.');
  if (runDir === '/Users' || runDir.startsWith('/Users/')) throw new Error('The run folder must lie outside /Users.');
  if (typeof label !== 'string' || /\n/.test(label)) throw new Error('The profile needs a one-line label.');
  if (listenPort !== null) port(listenPort, 'the listening port');
  if (!Array.isArray(connectPorts)) throw new Error('The profile needs the ports to connect to as a list.');
  connectPorts.forEach((p) => port(p, 'each port to connect to'));
  if (!Array.isArray(denyRead)) throw new Error('The profile needs the paths to deny as a list.');
  const lines = [
    '(version 1)',
    `;; slice p32-5c: ${label}`,
    '(allow default)',
    '',
    ';; ---- File reads: nothing under these trees, except the run folder and the Node install.',
    '(deny file-read*',
    ...DENIED_READ_TREES.map((t) => `  (subpath ${quoted(t)})`).map((l, i, a) => (i === a.length - 1 ? `${l})` : l)),
    '(allow file-read-metadata',
    ...[...ancestors(runDir), ...ancestors(nodeDir)].map((a) => `  (literal ${quoted(a)})`),
    ')',
    `(allow file-read* (subpath ${quoted(nodeDir)}))`,
    `(allow file-read* (subpath ${quoted(runDir)}))`,
    ...(denyRead.length > 0
      ? [';; ---- Files no sandboxed process may read, wherever they lie (the key file and the node-address file).', `(deny file-read* ${denyRead.map((p) => `(subpath ${quoted(p)})`).join(' ')})`]
      : []),
    '',
    ';; ---- File writes: only inside the run folder (plus the null and tty devices).',
    '(deny file-write*)',
    `(allow file-write* (subpath ${quoted(runDir)}))`,
    '(allow file-write-data (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))',
    '',
    ';; ---- Programs: only from the Node install and the run folder. No shell.',
    '(deny process-exec)',
    `(allow process-exec (subpath ${quoted(nodeDir)}) (subpath ${quoted(runDir)}))`,
    '',
    ';; ---- No IPC to system services.',
    '(deny mach-lookup)',
    '(deny appleevent-send)',
    '',
    ';; ---- Network: only the named ports of this Mac ("localhost" is every address of this Mac).',
    ';; No Unix sockets, so no DNS. The host cannot be narrowed to 127.0.0.1 here: the process binds 127.0.0.1 itself.',
    '(deny network*)',
  ];
  if (listenPort !== null) {
    lines.push(`(allow network-bind (local ip "localhost:${listenPort}"))`);
    lines.push(`(allow network-inbound (local ip "localhost:${listenPort}"))`);
  }
  for (const p of connectPorts) lines.push(`(allow network-outbound (remote ip "localhost:${p}"))`);
  return `${lines.join('\n')}\n`;
}

/** The ports a profile allows, read back from its text: { listen: number[], connect: number[], anyPort: boolean }. */
export function portsOfProfile(text) {
  const listen = [...text.matchAll(/\(allow network-inbound \(local ip "localhost:(\d+)"\)\)/g)].map((m) => Number(m[1]));
  const connect = [...text.matchAll(/\(allow network-outbound \(remote ip "localhost:(\d+)"\)\)/g)].map((m) => Number(m[1]));
  const anyPort = /localhost:\*|"\*:/.test(text);
  return { listen, connect, anyPort };
}
// No demonstration import: this file stays when the demonstration is removed.
