// The macOS sandbox profile of slice p32-6e (see README.md in this folder):
// the one profile under which the community agent's code runs, together with
// this project's driver (driver.mjs) and, before them, the probe (probe.mjs).
// Plain Node, no third-party code and no demonstration import: the runner
// writes the profile with this function, and the offline check tests what it
// writes.
//
// It follows the profile of slice p32-5c (../x402-reference/sandbox-profile.mjs)
// with three differences:
//  - the process may READ one more folder, the community agent's clone, which
//    lies in the main checkout's git-ignored .local folder under /Users (it is
//    loaded from there by absolute path and never copied);
//  - it may not LISTEN at all: no network-bind and no network-inbound line;
//  - the paths it may never read, whatever else is allowed (`denyRead`), are
//    denied after every allow line; the runner names the main checkout's
//    .dev-wallet folder there, so that the deny holds even if the clone's
//    allowance were ever widened to the checkout.
//
// What the rules are, in short: reads are denied under /Users, /Volumes,
// /private/tmp, /private/var/folders, /private/var/root, /Library/Keychains and
// /private/var/db, except inside the run folder, the Node installation and the
// clone; writes only inside the run folder; programs only from the Node
// installation and the run folder; no Mach lookups and no Apple events; no
// network except outbound connections to the named ports of this Mac. No Unix
// socket is allowed, so there is no DNS either.
//
// Limits, measured in slice p32-5b and not re-measured here: sandbox-exec
// accepts only "*" or "localhost" as the host of a network rule, and
// "localhost" matches every address of this Mac, not only 127.0.0.1. The
// servers this process connects to bind 127.0.0.1 themselves, and the runner
// records lsof's lines for them. That the rules take effect is proved by the
// probe in every run, not taken on trust.

import path from 'node:path';

export const DENIED_READ_TREES = Object.freeze(['/Users', '/Volumes', '/private/tmp', '/private/var/folders', '/private/var/root', '/Library/Keychains', '/private/var/db']);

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

function port(value) {
  if (!Number.isInteger(value) || value < 1024 || value > 65535) throw new Error(`The profile takes ports from 1024 to 65535, not ${JSON.stringify(value)}.`);
  return value;
}

function quoted(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || /["\\\n]/.test(p)) throw new Error(`The profile takes absolute paths without quotes or backslashes, not ${JSON.stringify(p)}.`);
  return `"${p}"`;
}

/**
 * Writes the profile.
 *
 * @param {object} options
 * @param {string} options.runDir the run folder (absolute, outside /Users)
 * @param {string} options.nodeDir the Node installation (absolute)
 * @param {string} options.cloneDir the community agent's clone (absolute), which may be read and not written
 * @param {number[]} options.connectPorts the ports of this Mac the process may connect to
 * @param {string[]} [options.denyRead] absolute paths no read may reach, wherever they lie
 * @param {string} options.label one line naming the process, written as a comment
 */
export function communityAgentProfile({ runDir, nodeDir, cloneDir, connectPorts, denyRead = [], label }) {
  quoted(runDir);
  if (runDir === '/Users' || runDir.startsWith('/Users/')) throw new Error('The run folder must lie outside /Users.');
  quoted(nodeDir);
  quoted(cloneDir);
  if (cloneDir === '/' || cloneDir === '/Users' || path.dirname(cloneDir) === '/Users') throw new Error('The clone folder must be a folder of its own, not / or /Users or a home folder.');
  if (typeof label !== 'string' || /\n/.test(label)) throw new Error('The profile needs a one-line label.');
  if (!Array.isArray(connectPorts) || connectPorts.length === 0) throw new Error('The profile needs the ports to connect to as a non-empty list.');
  connectPorts.forEach(port);
  if (!Array.isArray(denyRead)) throw new Error('The profile needs the paths to deny as a list.');
  denyRead.forEach(quoted);
  const metadata = [...new Set([...ancestors(runDir), ...ancestors(nodeDir), ...ancestors(cloneDir)])];
  const lines = [
    '(version 1)',
    `;; slice p32-6e: ${label}`,
    '(allow default)',
    '',
    ';; ---- File reads: nothing under these trees, except the run folder, the Node install and the clone.',
    '(deny file-read*',
    ...DENIED_READ_TREES.map((t, i, a) => `  (subpath ${quoted(t)})${i === a.length - 1 ? ')' : ''}`),
    '(allow file-read-metadata',
    ...metadata.map((a) => `  (literal ${quoted(a)})`),
    ')',
    `(allow file-read* (subpath ${quoted(nodeDir)}))`,
    `(allow file-read* (subpath ${quoted(runDir)}))`,
    `(allow file-read* (subpath ${quoted(cloneDir)}))`,
    ...(denyRead.length > 0 ? [';; ---- Paths no read may reach, wherever they lie (after every allow line, so the deny wins).', `(deny file-read* ${denyRead.map((p) => `(subpath ${quoted(p)})`).join(' ')})`] : []),
    '',
    ';; ---- File writes: only inside the run folder (plus the null and tty devices). The clone is not writable.',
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
    ';; ---- Network: no listening at all; outbound only to the named ports of this Mac. No Unix sockets, so no DNS.',
    '(deny network*)',
    ...connectPorts.map((p) => `(allow network-outbound (remote ip "localhost:${p}"))`),
  ];
  return `${lines.join('\n')}\n`;
}

/** What a profile allows on the network, read back from its text. */
export function networkOfProfile(text) {
  return {
    connect: [...text.matchAll(/\(allow network-outbound \(remote ip "localhost:(\d+)"\)\)/g)].map((m) => Number(m[1])),
    listens: /\(allow network-(bind|inbound)/.test(text),
    anyPort: /localhost:\*|"\*:/.test(text),
    allowLines: (text.match(/\(allow network/g) ?? []).length,
  };
}
