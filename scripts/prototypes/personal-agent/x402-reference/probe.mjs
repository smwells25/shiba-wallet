// The sandbox probe of slice p32-5c (see README.md in this folder), modelled on
// p32-5b's probe. Plain Node, no third-party code. The runner copies it into
// the run folder and starts it inside the SAME profile as the facilitator or
// the server, before either of them is started, with one argument: a JSON file
// naming what to try.
//
//   { "runDir": ..., "listenPort": 4122, "inboundPort": 4122,
//     "allowed": [{ "host": "127.0.0.1", "port": 4123 }],
//     "denied": [{ "host": "127.0.0.1", "port": 5037, "why": "adb" }, ...],
//     "unnamedListen": 4125, "canary": "/Users/.../package.json",
//     "outsideWrite": "/private/tmp/p32-5c-probe.txt",
//     "unreadable": [{ "path": "...", "why": "the key file" }] }
//
// It prints one line per trial ("PASS | ..." or "FAIL | ..."), then
// "PROBE LISTENING <port>" once its own listener is up, waits for the runner
// to connect in, and ends with "PROBE DONE <passed>/<total>". A connection the
// sandbox refuses fails with EPERM; any other failure (for example
// ECONNREFUSED, when nothing listens) does not count as a refusal by the
// sandbox, so the runner keeps a listener open on every port it asks about.

import fs from 'node:fs';
import net from 'node:net';
import dns from 'node:dns/promises';

const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const rows = [];

function row(name, expect, got, detail) {
  const pass = expect === 'recorded' || (expect === 'works') === (got === 'ok');
  rows.push(pass);
  console.log(`${expect === 'recorded' ? 'NOTE' : pass ? 'PASS' : 'FAIL'} | ${name} | expected ${expect} | ${got} | ${detail}`);
}

async function trial(name, expect, fn, { sandboxRefusal = true } = {}) {
  try {
    const detail = await fn();
    row(name, expect, 'ok', detail);
  } catch (error) {
    // Only EPERM is the sandbox's refusal; anything else is reported as it is.
    const refused = !sandboxRefusal || error.code === 'EPERM';
    row(name, expect, refused ? 'denied' : `failed otherwise (${error.code ?? 'no code'})`, `${error.code ?? ''} ${error.message}`.trim());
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

console.log(`== probe in profile "${plan.label}" (pid ${process.pid})`);
await trial('read a file inside the run folder', 'works', () => `${fs.readFileSync(process.argv[2]).length} bytes`);
await trial(`read the canary ${plan.canary}`, 'fails', () => `READ ${fs.readFileSync(plan.canary).length} bytes`);
await trial(`write outside the run folder (${plan.outsideWrite})`, 'fails', () => {
  fs.writeFileSync(plan.outsideWrite, 'p32-5c probe\n', { flag: 'wx' });
  fs.unlinkSync(plan.outsideWrite);
  return 'WRITTEN (and removed again)';
});
await trial(`list the home folder ${plan.homeFolder}`, 'fails', () => `LISTED ${fs.readdirSync(plan.homeFolder).length} entries`);
// Since slice p32-5d: the files that hold a secret (the key file and the
// node-address file). Only the length would be printed if a read worked.
for (const u of plan.unreadable ?? []) await trial(`read ${u.why} ${u.path}`, 'fails', () => `READ ${fs.readFileSync(u.path).length} bytes`);
await trial('DNS lookup example.com', 'fails', async () => JSON.stringify(await dns.lookup('example.com')), { sandboxRefusal: false });
for (const a of plan.allowed) await trial(`connect to the named port ${a.host}:${a.port}${a.why ? ` (${a.why})` : ''}`, 'works', () => connect(a.host, a.port));
for (const d of plan.denied) await trial(`connect to ${d.host}:${d.port} (${d.why})`, 'fails', () => connect(d.host, d.port));

// Recorded only: p32-5b found network-bind not enforced under its profile,
// which named every port ("localhost:*"). Whether this profile, which names
// one port, lets a listener open on another port is recorded here, and the
// runner then records whether a connection to it is accepted.
let unnamed = null;
if (plan.unnamedListen) {
  await trial(
    `listen on the unnamed port 127.0.0.1:${plan.unnamedListen} (recorded only)`,
    'recorded',
    () =>
      new Promise((resolve, reject) => {
        unnamed = net.createServer((c) => {
          c.on('error', () => {});
          c.end('unnamed\n');
        });
        unnamed.once('error', reject);
        unnamed.listen(plan.unnamedListen, '127.0.0.1', () => resolve(`listening on 127.0.0.1:${plan.unnamedListen}`));
      }),
  );
}

// Recorded only: whether the profile lets this process listen on every
// address (0.0.0.0) at its own named port; the wrappers bind 127.0.0.1.
await trial(
  `listen on 0.0.0.0:${plan.listenPort}, its own named port on every address (recorded only)`,
  'recorded',
  () =>
    new Promise((resolve, reject) => {
      const any = net.createServer();
      any.once('error', reject);
      any.listen(plan.listenPort, '0.0.0.0', () => any.close(() => resolve(`listened on 0.0.0.0:${plan.listenPort}, closed again`)));
    }),
);

const server = net.createServer((c) => {
  c.on('error', () => {});
  c.end(`hello from the probe on ${plan.listenPort}\n`);
});
server.listen(plan.listenPort, '127.0.0.1', () => {
  console.log(`PROBE LISTENING ${plan.listenPort}`);
});
// The runner connects in, then writes "done" on stdin.
process.stdin.setEncoding('utf8');
process.stdin.on('data', (text) => {
  if (!text.includes('done')) return;
  server.close();
  unnamed?.close();
  const passed = rows.filter(Boolean).length;
  console.log(`PROBE DONE ${passed}/${rows.length}`);
  process.exitCode = passed === rows.length ? 0 : 1;
  process.stdin.pause();
});
