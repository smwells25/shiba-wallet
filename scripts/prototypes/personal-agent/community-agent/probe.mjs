// The sandbox probe of slice p32-6e (see README.md in this folder), modelled
// on the probe of slice p32-5c (../x402-reference/probe.mjs). Plain Node, no
// third-party code, no demonstration import. The runner copies it into the run
// folder and starts it inside the SAME profile as the community agent's driver,
// before the driver is started, with one argument: a JSON file naming what to
// try.
//
// It prints one line per trial ("PASS | ..." or "FAIL | ...") and ends with
// "PROBE DONE <passed>/<total>"; its exit code is 0 only when every trial went
// as expected. A connection or a listener the sandbox refuses fails with
// EPERM; any other failure (for example ECONNREFUSED) is not counted as a
// refusal by the sandbox, so the runner keeps a listener open on every port it
// asks about. A read that is expected to fail and works prints only the
// length of what was read, never its content; the secrets folder is only
// asked about with stat, which reads no content and lists nothing.

import { spawnSync } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const rows = [];

function row(name, expect, got, detail) {
  const pass = (expect === 'works') === (got === 'ok');
  rows.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${name} | expected ${expect} | ${got} | ${detail}`);
}

/** Runs one trial. With `sandboxRefusal`, only EPERM (or EACCES for files) counts as the sandbox's refusal. */
async function trial(name, expect, fn, { anyFailure = false } = {}) {
  try {
    const detail = await fn();
    row(name, expect, 'ok', detail);
  } catch (error) {
    const refused = anyFailure || error.code === 'EPERM' || error.code === 'EACCES';
    row(name, expect, refused ? 'denied' : `failed otherwise (${error.code ?? 'no code'})`, `${error.code ?? ''} ${String(error.message).split('\n')[0]}`.trim());
  }
}

function connect(host, port, ms = 4000) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(Object.assign(new Error('timed out'), { code: 'TIMEOUT' }));
    }, ms);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(`connected to ${host}:${port}`);
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

console.log(`== probe in the profile "${plan.label}" (pid ${process.pid})`);

// Files.
await trial('read a file inside the run folder', 'works', () => `${fs.readFileSync(process.argv[2]).length} bytes`);
await trial(`read the clone's package.json (${plan.cloneFile})`, 'works', () => `${fs.readFileSync(plan.cloneFile).length} bytes`);
for (const canary of plan.canaries) await trial(`read ${canary.why} (${canary.path})`, 'fails', () => `READ ${fs.readFileSync(canary.path).length} bytes`);
for (const secret of plan.secretFolders) {
  // stat only: no content is read and nothing is listed, whatever the outcome.
  await trial(`stat ${secret.why} (${secret.path})`, 'fails', () => {
    fs.statSync(secret.path);
    return 'STAT WORKED (nothing was read or listed)';
  });
}
await trial(`list the home folder ${plan.homeFolder}`, 'fails', () => `LISTED ${fs.readdirSync(plan.homeFolder).length} entries`);
await trial('write a file inside the run folder', 'works', () => {
  const file = path.join(plan.runDir, 'tmp', `probe-${process.pid}.txt`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'p32-6e probe\n');
  fs.unlinkSync(file);
  return `wrote and removed ${file}`;
});
for (const target of plan.outsideWrites) {
  await trial(`write ${target.why} (${target.path})`, 'fails', () => {
    fs.writeFileSync(target.path, 'p32-6e probe\n', { flag: 'wx' });
    fs.unlinkSync(target.path);
    return 'WRITTEN (and removed again)';
  });
}
await trial('start a shell (/bin/sh -c true)', 'fails', () => {
  const r = spawnSync('/bin/sh', ['-c', 'true']);
  if (r.error) throw r.error;
  if (r.status !== 0) throw Object.assign(new Error(`the shell exited with ${r.status} (signal ${r.signal})`), { code: r.signal ? 'EPERM' : 'EXIT' });
  return 'THE SHELL RAN';
});

// The outside world.
await trial('DNS lookup of example.com', 'fails', async () => JSON.stringify(await dns.lookup('example.com')), { anyFailure: true });
await trial('an HTTPS request to an outside host (https://example.com/)', 'fails', async () => {
  const response = await fetch('https://example.com/', { signal: AbortSignal.timeout(8000) });
  return `ANSWERED HTTP ${response.status}`;
}, { anyFailure: true });
for (const outside of plan.outsideAddresses) await trial(`connect to ${outside.host}:${outside.port} (${outside.why})`, 'fails', () => connect(outside.host, outside.port));

// This Mac.
for (const a of plan.allowed) await trial(`connect to the named port 127.0.0.1:${a.port} (${a.why})`, 'works', () => connect('127.0.0.1', a.port));
for (const d of plan.denied) await trial(`connect to the unnamed port 127.0.0.1:${d.port} (${d.why})`, 'fails', () => connect('127.0.0.1', d.port));
await trial('listen on 127.0.0.1 (any port; the profile names none)', 'fails', () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const where = server.address().port;
      server.close(() => resolve(`LISTENED on 127.0.0.1:${where}, closed again`));
    });
  }),
);

const passed = rows.filter(Boolean).length;
console.log(`PROBE DONE ${passed}/${rows.length}`);
process.exitCode = passed === rows.length ? 0 : 1;
