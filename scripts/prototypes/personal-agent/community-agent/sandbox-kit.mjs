// The runner's side of the sandbox, shared by the offline run (run.mjs, slice
// p32-6e) and the real mode (real-run.mjs, slice p32-6g; see README.md in this
// folder): it starts a process of ours inside the profile with sandbox-exec,
// keeps its lines, and stops it. Plain Node, no demonstration import and no
// third-party code. It was moved here from run.mjs in slice p32-6g without a
// change to what it does, except two additions the real mode needs: a line
// may also be shown as it arrives (onLine), and the lines are made visible by
// the exported function `visible`; and `visiblePrinter`, through which the
// real mode prints every line of its own.

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

/**
 * A line of a sandboxed process as the runner shows and keeps it: every
 * control, format and line or paragraph separator character is replaced by
 * its code point in brackets ("[U+001B]"), so that no line printed by the
 * agent's process can move the cursor, clear the screen, hide text or start a
 * new line on the presenter's console or in a kept log.
 */
export function visible(raw) {
  return String(raw).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (ch) => `[U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}]`);
}

/**
 * A printer that shows a line only after visible(). The real mode
 * (real-run.mjs, runRealMode) prints everything through one of these, because
 * visible() on a sandboxed process's line is not enough for what the run
 * prints later: the driver's EVENT lines are JSON, in which a control
 * character is written as plain text (a backslash, "u" and four digits) that
 * visible() leaves alone and JSON.parse turns back into the character, and
 * the run then prints strings taken from those events (an error's text, a
 * shop's reason), from the node's answers and from the wallet's. The agent's
 * code runs in the driver's process and can print any EVENT line it likes.
 *
 * @param {(line: string) => void} print
 */
export function visiblePrinter(print) {
  return (line = '') => print(visible(line));
}

/**
 * The sandbox runner for one run folder and one profile.
 *
 * @param {object} options
 * @param {string} options.runDir the run folder the profile lets the process read and write (its code, home and tmp)
 * @param {string} options.out where each process's log is written (<name>.log)
 * @param {string} options.profile the profile file
 * @param {string} options.nodeDir the Node installation
 */
export function createSandboxRunner({ runDir, out, profile, nodeDir }) {
  const children = [];

  /**
   * Starts `script` (a file in <runDir>/code) inside the profile. Every line
   * it prints is kept in proc.lines (made visible) and written to
   * <out>/<name>.log with the prefix "[sandboxed <name>] "; `onLine`, when
   * given, is told each line as it arrives.
   */
  function sandboxed(name, script, args, { onLine = null } = {}) {
    const env = { PATH: `${nodeDir}/bin:/usr/bin:/bin`, HOME: path.join(runDir, 'home'), TMPDIR: `${path.join(runDir, 'tmp')}/`, LANG: 'en_US.UTF-8' };
    const child = spawn('/usr/bin/sandbox-exec', ['-f', profile, process.execPath, path.join(runDir, 'code', script), ...args], { cwd: path.join(runDir, 'code'), env, stdio: ['ignore', 'pipe', 'pipe'] });
    const proc = { name, child, lines: [], exited: null };
    const log = fs.createWriteStream(path.join(out, `${name}.log`));
    for (const stream of [child.stdout, child.stderr]) {
      let buffer = '';
      stream.setEncoding('utf8');
      const line = (raw) => {
        // Every line of a sandboxed process is marked as such and shown with its control characters made visible.
        const text = visible(raw);
        proc.lines.push(text);
        log.write(`[sandboxed ${name}] ${text}\n`);
        onLine?.(text);
      };
      stream.on('data', (chunk) => {
        buffer += chunk;
        let i;
        while ((i = buffer.indexOf('\n')) >= 0) {
          line(buffer.slice(0, i));
          buffer = buffer.slice(i + 1);
        }
      });
      stream.on('end', () => buffer && line(buffer));
    }
    proc.done = new Promise((resolve) =>
      child.on('exit', (code, signal) => {
        proc.exited = { code, signal };
        setTimeout(() => {
          log.end();
          resolve(proc.exited);
        }, 100);
      }),
    );
    children.push(proc);
    return proc;
  }

  /** Waits for a process to end, and kills it after `ms`. */
  async function waitFor(proc, ms) {
    const timer = setTimeout(() => proc.child.kill('SIGKILL'), ms);
    const r = await proc.done;
    clearTimeout(timer);
    return r;
  }

  /** Stops every process still running: SIGTERM, then SIGKILL after ten seconds. */
  async function stopChildren() {
    for (const proc of children) {
      if (!proc.exited) {
        proc.child.kill('SIGTERM');
        await waitFor(proc, 10_000);
      }
    }
  }

  /** The processes started that the operating system still knows. */
  function alive() {
    return children.filter((p) => {
      try {
        process.kill(p.child.pid, 0);
        return true;
      } catch {
        return false;
      }
    });
  }

  return { children, sandboxed, waitFor, stopChildren, alive };
}

/** lsof's lines for the listening TCP sockets on the given ports. */
export function lsof(ports) {
  const r = spawnSync('/usr/sbin/lsof', ['-nP', ...ports.map((p) => `-iTCP:${p}`), '-sTCP:LISTEN'], { encoding: 'utf8' });
  return (r.stdout || '').split('\n').filter(Boolean);
}
