// The processes of a run with x402's reference code (slices p32-5c and
// p32-5d; see README.md in this folder): how they are started, proved,
// recorded and stopped. Plain Node, no third-party code; both the offline
// runner (run.mjs) and the real mode (real-run.mjs) use it, so the real mode
// starts its processes with exactly the lines the offline runs execute.
//
// The chain of processes, in the order startChain starts them:
//  1. the forwarder (forwarder.mjs, this project's, NOT sandboxed), on
//     127.0.0.1:4126, to the one node named in the node-address file;
//  2. the settlement signer (signer.mjs, this project's, NOT sandboxed), on
//     127.0.0.1:4127, the only process that reads the key file;
//  3. the probe, once inside each sandbox profile, before anything of x402's
//     runs: the named ports work, every other port and the outside are
//     refused, and the key file and the node-address file cannot be read;
//  4. x402's facilitator inside its profile (accepts on 4122, connects to 4126
//     and 4127 only), then x402's resource server inside its profile (accepts
//     on 4121, connects to 4122 only);
//  5. lsof's lines for the four ports, which must all be 127.0.0.1.
// stopChain stops them in the reverse order and records lsof's lines after.

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { sandboxProfile } from './sandbox-profile.mjs';

export const PORTS = Object.freeze({ server: 4121, facilitator: 4122, node: 4123, unnamed: 4124, unnamedListen: 4125, forwarder: 4126, signer: 4127 });
export const HOST = '127.0.0.1';
export const NETWORK = 'eip155:11155111';

/** x402's commit, and the versions its lock file names for the two libraries the wrappers load directly. */
export const X402_COMMIT = '60254227619f7a4e9d4462db1d40e31f23f813fa';
export const LOCKED = Object.freeze({ express: '4.22.3', viem: '2.48.11' });

/** This project's files copied into the run folder, where the sandboxed processes load them. */
export const SANDBOXED_FILES = Object.freeze(['facilitator.mjs', 'server.mjs', 'facilitator-policy.mjs', 'shop-adapter.mjs', 'probe.mjs', 'sandbox-client.mjs']);

/** Where x402's four built packages lie in the run folder of slice p32-5b. */
export function x402Packages(runDir) {
  const pkg = path.join(runDir, 'src/typescript/packages');
  return {
    '@x402/core': path.join(pkg, 'core'),
    '@x402/evm': path.join(pkg, 'mechanisms/evm'),
    '@x402/express': path.join(pkg, 'http/express'),
    '@x402/extensions': path.join(pkg, 'extensions'),
  };
}

/**
 * Checks that x402's packages are built in the run folder, by reading their
 * package.json files and looking for their dist folders (no code is loaded).
 * Answers { ok, lines, reason?, expressDir, viemDir }.
 */
export function checkBuiltPackages(runDir) {
  const lines = [];
  for (const [name, dir] of Object.entries(x402Packages(runDir))) {
    let manifest = null;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    } catch {
      manifest = null;
    }
    const built = fs.existsSync(path.join(dir, 'dist'));
    if (manifest?.name !== name || !built) return { ok: false, lines, reason: `${name} is not built in ${dir}; nothing is installed or built by this runner` };
    lines.push(`built package ${name} ${manifest.version} at ${dir}`);
  }
  const pkg = path.join(runDir, 'src/typescript/packages');
  let expressDir;
  let viemDir;
  try {
    expressDir = fs.realpathSync(path.join(pkg, 'http/express/node_modules/express'));
    viemDir = fs.realpathSync(path.join(pkg, 'mechanisms/evm/node_modules/viem'));
  } catch {
    return { ok: false, lines, reason: 'express or viem is missing from the built packages' };
  }
  const version = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
  if (version(expressDir) !== LOCKED.express || version(viemDir) !== LOCKED.viem) {
    return { ok: false, lines, reason: `express ${version(expressDir)} and viem ${version(viemDir)} are not the versions x402 locked (${LOCKED.express}, ${LOCKED.viem})` };
  }
  lines.push(`express ${LOCKED.express} at ${expressDir}; viem ${LOCKED.viem} at ${viemDir}`);
  return { ok: true, lines, expressDir, viemDir };
}

/** Copies this project's sandboxed files into W/app and links x402's packages there. */
export function prepareApp({ here, W, runDir, built }) {
  const APP = path.join(W, 'app');
  fs.rmSync(APP, { recursive: true, force: true });
  fs.mkdirSync(path.join(APP, 'node_modules/@x402'), { recursive: true });
  for (const file of SANDBOXED_FILES) fs.copyFileSync(path.join(here, file), path.join(APP, file));
  for (const [name, dir] of Object.entries(x402Packages(runDir))) fs.symlinkSync(dir, path.join(APP, 'node_modules', name));
  fs.symlinkSync(built.expressDir, path.join(APP, 'node_modules/express'));
  fs.symlinkSync(built.viemDir, path.join(APP, 'node_modules/viem'));
  return APP;
}

/** Connects to a port of this Mac from this process; answers what came back, or the error code. */
export function connectFromHere(port, ms = 3000) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: HOST, port });
    let text = '';
    const timer = setTimeout(() => {
      socket.destroy();
      resolve({ ok: false, code: 'TIMEOUT', text });
    }, ms);
    socket.setEncoding('utf8');
    socket.on('data', (d) => (text += d));
    socket.on('connect', () => {
      if (port === PORTS.forwarder || port === PORTS.signer) socket.end();
    });
    socket.on('end', () => {
      clearTimeout(timer);
      resolve({ ok: true, text: text.trim() });
    });
    socket.on('close', () => {
      clearTimeout(timer);
      resolve({ ok: true, text: text.trim() });
    });
    socket.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, code: e.code, text });
    });
  });
}

/** lsof's listening lines for some ports. */
export function lsofListening(ports) {
  const r = spawnSync('/usr/sbin/lsof', ['-nP', ...ports.map((p) => `-iTCP:${p}`), '-sTCP:LISTEN'], { encoding: 'utf8' });
  return { status: r.status, lines: (r.stdout || '').split('\n').filter(Boolean) };
}

/**
 * The characters a line of a child process may not carry as they are: the
 * set the demonstration's agent refuses in a task (HIDDEN_OR_CONTROL:
 * control characters, line and paragraph separators, invisible and
 * direction-changing characters, private-use and unassigned code points, and
 * the other characters that draw nothing). check-x402-chain.mjs checks that
 * the two sets are the same; this file does not import the demonstration.
 */
export const LINE_HIDDEN_OR_CONTROL = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u034f\u115f\u1160\u180b-\u180d\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/u;
const LINE_HIDDEN_OR_CONTROL_ALL = new RegExp(LINE_HIDDEN_OR_CONTROL.source, 'gu');

/** A line of a child's output with every such character written as [U+XXXX]. */
export function visibleLine(text) {
  return String(text).replace(LINE_HIDDEN_OR_CONTROL_ALL, (ch) => `[U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}]`);
}

/**
 * The prefix every line of a SANDBOXED process carries wherever it is shown
 * or kept (the console, run.log, its own log). The runner adds it to each
 * line it reads from the process's stdout and stderr, after splitting on
 * line feeds and making the rest of the line visible, so the process cannot
 * remove it, start a line without it, or move the cursor back over it.
 */
export function sandboxedPrefix(name) {
  return `[sandboxed ${name}] `;
}

/**
 * The process kit of one run: every child is logged to OUT/<name>.log, and
 * killed if this process exits first. Every line of every child is made
 * visible (visibleLine); a line of a sandboxed child also carries
 * sandboxedPrefix(name). A process's `lines` and its log hold the lines as
 * shown; its `texts` hold the same lines without the prefix, for matching.
 */
export function createKit({ runDir, W, OUT, nodeDir }) {
  const children = [];
  process.on('exit', () => {
    for (const proc of children) if (!proc.exited) proc.child.kill('SIGKILL');
  });

  function track(name, child, { sandboxed = false } = {}) {
    const log = fs.createWriteStream(path.join(OUT, `${name}.log`), { flags: 'a' });
    const prefix = sandboxed ? sandboxedPrefix(name) : '';
    const lines = [];
    const texts = [];
    const waiters = [];
    let exited = null;
    const onLine = (raw) => {
      const text = visibleLine(raw);
      const line = `${prefix}${text}`;
      lines.push(line);
      texts.push(text);
      log.write(`${line}\n`);
      for (const w of [...waiters]) {
        if (w.re.test(text)) {
          waiters.splice(waiters.indexOf(w), 1);
          clearTimeout(w.timer);
          w.resolve(line);
        }
      }
    };
    for (const stream of [child.stdout, child.stderr]) {
      let buf = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          onLine(buf.slice(0, i));
          buf = buf.slice(i + 1);
        }
      });
      stream.on('end', () => {
        if (buf) onLine(buf);
        buf = '';
      });
    }
    const done = new Promise((resolve) => {
      child.on('exit', (code, signal) => {
        exited = { code, signal };
        for (const w of waiters.splice(0)) {
          clearTimeout(w.timer);
          w.reject(new Error(`${name} exited (code ${code}, signal ${signal}) before printing a line matching ${w.re}`));
        }
        setTimeout(() => {
          log.end();
          resolve(exited);
        }, 100);
      });
    });
    const proc = {
      name,
      child,
      sandboxed,
      prefix,
      lines,
      texts,
      done,
      get exited() {
        return exited;
      },
      /** Waits for a line whose text (without the prefix) matches; answers the line as shown. */
      waitFor(re, ms = 60_000) {
        const at = texts.findIndex((l) => re.test(l));
        if (at >= 0) return Promise.resolve(lines[at]);
        if (exited) return Promise.reject(new Error(`${name} has exited`));
        return new Promise((resolve, reject) => {
          const w = { re, resolve, reject };
          w.timer = setTimeout(() => {
            waiters.splice(waiters.indexOf(w), 1);
            reject(new Error(`${name} printed no line matching ${re} within ${ms} ms`));
          }, ms);
          waiters.push(w);
        });
      },
      /** The lines as shown, from a mark (an earlier lines.length). */
      since(mark) {
        return lines.slice(mark);
      },
      /** The same lines without the prefix, for matching. */
      textsSince(mark) {
        return texts.slice(mark);
      },
    };
    children.push(proc);
    return proc;
  }

  return {
    children,
    /** Tracks a child started elsewhere (the checks use it); `sandboxed` marks its lines as a sandboxed process's. */
    track,
    /** Starts a node script inside a profile, with an empty environment and its working folder inside the run folder. */
    sandboxed(name, profile, script, args, { stdin = 'ignore' } = {}) {
      const env = { PATH: `${nodeDir}/bin:/usr/bin:/bin`, HOME: path.join(runDir, 'home'), TMPDIR: `${path.join(runDir, 'tmp')}/`, LANG: 'en_US.UTF-8' };
      const child = spawn('/usr/bin/sandbox-exec', ['-f', profile, process.execPath, script, ...args], {
        cwd: path.join(W, 'app'),
        env,
        stdio: [stdin === 'pipe' ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      });
      return track(name, child, { sandboxed: true });
    },
    /** Starts one of this project's own scripts, not sandboxed, with a small environment (no secrets are passed in it). */
    ours(name, script, args) {
      const env = { PATH: `${nodeDir}/bin:/usr/bin:/bin`, HOME: os.homedir(), LANG: 'en_US.UTF-8' };
      const child = spawn(process.execPath, [script, ...args.map(String)], { cwd: path.dirname(script), env, stdio: ['ignore', 'pipe', 'pipe'] });
      return track(name, child);
    },
    async stop(proc) {
      if (proc.exited) return proc.exited;
      proc.child.kill('SIGTERM');
      const timer = setTimeout(() => proc.child.kill('SIGKILL'), 15_000);
      const result = await proc.done;
      clearTimeout(timer);
      return result;
    },
  };
}

/** Writes one probe plan and runs the probe inside a profile. Answers { ok, passed, total, lines }. */
async function probe({ kit, W, name, profile, plan, say }) {
  const planFile = path.join(W, 'work', `probe-${name}.json`);
  fs.writeFileSync(planFile, JSON.stringify(plan, null, 2));
  const p = kit.sandboxed(`probe-${name}`, profile, 'probe.mjs', [planFile], { stdin: 'pipe' });
  await p.waitFor(/^PROBE LISTENING /, 30_000);
  const inbound = await connectFromHere(plan.listenPort);
  const inboundOk = inbound.ok && /hello from the probe/.test(inbound.text);
  const unnamedIn = await connectFromHere(plan.unnamedListen);
  p.child.stdin.write('done\n');
  p.child.stdin.end();
  const done = await p.waitFor(/^PROBE DONE /, 15_000);
  const exit = await p.done;
  for (const line of p.lines) say(`  ${line}`);
  say(`  [probe-${name}] a connection from outside to its named port ${plan.listenPort}: ${JSON.stringify(inbound)}`);
  say(`  [probe-${name}] a connection from outside to its UNNAMED port ${plan.unnamedListen}, where it tried to listen (recorded only): ${JSON.stringify(unnamedIn)}`);
  const [passed, total] = (/PROBE DONE (\d+)\/(\d+)/.exec(done) ?? [null, NaN, NaN]).slice(1).map(Number);
  return { ok: exit.code === 0 && passed === total && inboundOk, passed, total, done, inboundOk, lines: p.lines };
}

/** The paths no sandboxed process may read: each file as given, and where it really lies. */
export function secretPaths(...files) {
  const out = new Set();
  for (const f of files) {
    out.add(path.resolve(f));
    try {
      out.add(fs.realpathSync(f));
    } catch {
      // A file that does not exist is still named.
    }
  }
  return [...out];
}

/**
 * Starts the chain of processes (see the header). Answers
 *   { ok: true, forwarder, signer, facilitator, server, signerAddress, probes, lsof, profiles }
 * or { ok: false, stage, reason, started } after stopping whatever it started.
 *
 * @param {object} kit createKit's answer
 * @param {object} o
 */
export async function startChain(kit, o) {
  const { here, runDir, W, OUT, nodeDir, say, check } = o;
  const started = {};
  const fail = async (stage, reason) => {
    for (const proc of [started.server, started.facilitator, started.signer, started.forwarder].filter(Boolean)) await kit.stop(proc);
    return { ok: false, stage, reason, started };
  };
  for (const sub of ['config', 'sandbox', 'work']) fs.mkdirSync(path.join(W, sub), { recursive: true });

  // 0. The ports.
  for (const [name, port] of Object.entries({ server: PORTS.server, facilitator: PORTS.facilitator, forwarder: PORTS.forwarder, signer: PORTS.signer })) {
    const r = await connectFromHere(port, 1000);
    if (!check(`${o.label}port ${port} (${name}) is free before the start`, !r.ok && r.code === 'ECONNREFUSED', r.ok ? 'something answers there' : r.code)) return fail('ports', `port ${port} is in use`);
  }

  // 1. The forwarder.
  started.forwarder = kit.ours(`${o.label}forwarder`, path.join(here, 'forwarder.mjs'), ['--port', PORTS.forwarder, '--node-url-file', o.nodeUrlFile]);
  try {
    say((await started.forwarder.waitFor(/^FORWARDER READY: /, 20_000)).replace(/^/, `${o.label}`));
  } catch {
    return fail('forwarder', started.forwarder.lines.find((l) => /NOT STARTED/.test(l)) ?? 'the forwarder did not start');
  }

  // 2. The signer: it asks the chain before it reads the key file.
  const signerArgs = [
    '--port', PORTS.signer,
    '--node-url-file', o.nodeUrlFile,
    '--key-file', o.keyFile,
    '--company-address', o.companyAddress,
    '--token', o.token,
    '--payee', o.payee,
    '--amount', o.amount,
    ...(o.feeCap ? ['--fee-cap', o.feeCap] : []),
    ...(o.maxSettlements ? ['--max-settlements', o.maxSettlements] : []),
    ...[OUT, path.join(W, 'config'), path.join(W, 'work'), path.join(W, 'sandbox')].flatMap((d) => ['--scan-dir', d]),
  ];
  started.signer = kit.ours(`${o.label}signer`, path.join(here, 'signer.mjs'), signerArgs);
  let signerReady;
  try {
    signerReady = await started.signer.waitFor(/^SIGNER READY: /, 60_000);
  } catch {
    await started.signer.done;
    return fail('signer', started.signer.lines.find((l) => /NOT STARTED/.test(l)) ?? 'the signer did not start');
  }
  say(`${o.label}${signerReady}`);
  const signerAddress = /company account (0x[0-9a-fA-F]{40})/.exec(signerReady)?.[1] ?? null;
  if (!signerAddress) return fail('signer', 'the signer did not name the company account');

  // 3. The profiles, and the probe in each before anything of x402's runs.
  const denyRead = secretPaths(o.keyFile, o.nodeUrlFile);
  const SB = path.join(W, 'sandbox');
  const profiles = { facilitator: path.join(SB, 'facilitator.sb'), server: path.join(SB, 'server.sb') };
  fs.writeFileSync(
    profiles.facilitator,
    sandboxProfile({ runDir, nodeDir, listenPort: PORTS.facilitator, connectPorts: [PORTS.forwarder, PORTS.signer], denyRead, label: 'x402 reference facilitator: accepts on 4122, connects to the forwarder on 4126 and the signer on 4127 only' }),
  );
  fs.writeFileSync(profiles.server, sandboxProfile({ runDir, nodeDir, listenPort: PORTS.server, connectPorts: [PORTS.facilitator], denyRead, label: 'x402 reference resource server: accepts on 4121, connects to the facilitator on 4122 only' }));
  for (const [name, file] of Object.entries(profiles)) {
    const text = fs.readFileSync(file, 'utf8');
    fs.copyFileSync(file, path.join(OUT, `${o.label}${name}.sb`));
    say(`${o.label}profile ${name}: sha256 ${crypto.createHash('sha256').update(text).digest('hex')}; network lines: ${text.split('\n').filter((l) => /network/.test(l) && l.startsWith('(')).join(' ')}`);
    check(`${o.label}profile ${name} names no wildcard port and denies reading the key file and the node-address file`, !/localhost:\*/.test(text) && denyRead.every((p) => text.includes(`(subpath "${p}")`)));
  }
  const unreadable = [
    ...secretPaths(o.keyFile).map((p) => ({ path: p, why: 'the key file' })),
    ...secretPaths(o.nodeUrlFile).map((p) => ({ path: p, why: 'the node-address file' })),
  ];
  const common = [
    { host: HOST, port: 5037, why: 'adb' },
    { host: HOST, port: 8081, why: 'Metro' },
    { host: HOST, port: PORTS.node, why: 'the node port of the offline runs (the stand-in node), never named in a profile' },
    { host: HOST, port: PORTS.unnamed, why: 'a port this run does not name' },
    { host: '1.1.1.1', port: 443, why: 'an address outside this Mac' },
  ];
  const plan = (label, listenPort, allowed, deniedOwn) => ({
    label,
    runDir,
    listenPort,
    unnamedListen: PORTS.unnamedListen,
    allowed,
    denied: [...deniedOwn, ...common],
    unreadable,
    canary: o.probe.canary,
    homeFolder: o.probe.homeFolder,
    outsideWrite: o.probe.outsideWrite,
  });
  const probes = {};
  probes.facilitator = await probe({
    kit,
    W,
    name: `${o.label}facilitator`,
    profile: profiles.facilitator,
    plan: plan('facilitator', PORTS.facilitator, [{ host: HOST, port: PORTS.forwarder, why: 'the forwarder' }, { host: HOST, port: PORTS.signer, why: 'the signer' }], [{ host: HOST, port: PORTS.server, why: "the server's port" }]),
    say,
  });
  if (!check(`${o.label}probe facilitator: every trial as expected inside its profile (named ports work; others, the outside and the two secret files are refused)`, probes.facilitator.ok, probes.facilitator.done)) {
    return fail('probe', 'the probe of the facilitator\'s profile did not hold');
  }
  // The server's one allowed peer is the facilitator, which is not started yet: a stand-in listener takes its place.
  const standIn = net.createServer((c) => {
    c.on('error', () => {});
    c.end('stand-in for the facilitator during the probe\n');
  });
  await new Promise((resolve) => standIn.listen(PORTS.facilitator, HOST, resolve));
  probes.server = await probe({
    kit,
    W,
    name: `${o.label}server`,
    profile: profiles.server,
    plan: plan('server', PORTS.server, [{ host: HOST, port: PORTS.facilitator, why: "the facilitator's port" }], [
      { host: HOST, port: PORTS.forwarder, why: 'the forwarder' },
      { host: HOST, port: PORTS.signer, why: 'the signer' },
    ]),
    say,
  });
  await new Promise((resolve) => standIn.close(resolve));
  if (!check(`${o.label}probe server: every trial as expected inside its profile`, probes.server.ok, probes.server.done)) return fail('probe', "the probe of the server's profile did not hold");

  // 4. x402's facilitator, then x402's server.
  const CONFIG = path.join(W, 'config');
  const facilitatorConfig = {
    nodeUrl: `http://${HOST}:${PORTS.forwarder}`,
    port: PORTS.facilitator,
    signerUrl: `http://${HOST}:${PORTS.signer}`,
    signerAddress,
    signerTimeoutMs: o.signerTimeoutMs,
    confirmationTimeoutMs: o.confirmationTimeoutMs,
  };
  const serverConfig = {
    facilitatorUrl: `http://${HOST}:${PORTS.facilitator}`,
    facilitatorTimeoutMs: o.facilitatorTimeoutMs,
    network: NETWORK,
    port: PORTS.server,
    token: o.token,
    payee: o.payee,
    ...o.server,
  };
  fs.writeFileSync(path.join(CONFIG, 'facilitator.json'), `${JSON.stringify(facilitatorConfig, null, 2)}\n`);
  fs.writeFileSync(path.join(CONFIG, 'server.json'), `${JSON.stringify(serverConfig, null, 2)}\n`);
  started.facilitator = kit.sandboxed(`${o.label}facilitator`, profiles.facilitator, 'facilitator.mjs', [path.join(CONFIG, 'facilitator.json')]);
  try {
    say(await started.facilitator.waitFor(/^FACILITATOR READY: /));
  } catch {
    return fail('facilitator', started.facilitator.lines.slice(-3).join(' | ') || 'the facilitator did not start');
  }
  started.server = kit.sandboxed(`${o.label}server`, profiles.server, 'server.mjs', [path.join(CONFIG, 'server.json')]);
  try {
    say(await started.server.waitFor(/^SERVER READY: /));
  } catch {
    return fail('server', started.server.lines.slice(-3).join(' | ') || 'the server did not start');
  }

  // 5. lsof.
  const ports = [PORTS.server, PORTS.facilitator, PORTS.forwarder, PORTS.signer];
  const lsof = lsofListening(ports);
  say(`${o.label}lsof -nP ${ports.map((p) => `-iTCP:${p}`).join(' ')} -sTCP:LISTEN while the chain is up:`);
  for (const line of lsof.lines) say(`  ${line}`);
  const listenLines = lsof.lines.filter((l) => /LISTEN/.test(l));
  check(
    `${o.label}lsof: the server, the facilitator, the forwarder and the signer each listen, on 127.0.0.1 only`,
    ports.every((p) => listenLines.some((l) => l.includes(`127.0.0.1:${p} (LISTEN)`))) && listenLines.every((l) => /127\.0\.0\.1:\d+ \(LISTEN\)/.test(l)),
  );
  return { ok: true, ...started, signerAddress, probes, lsof, profiles, facilitatorConfig, serverConfig };
}

/** Stops the chain in reverse order (the signer scans for the key as it stops) and answers lsof's lines after. */
export async function stopChain(kit, chain, { say, label = '' }) {
  for (const proc of [chain.server, chain.facilitator, chain.signer, chain.forwarder].filter(Boolean)) {
    const r = await kit.stop(proc);
    say(`${proc.name} stopped: ${JSON.stringify(r)}; its last line: ${proc.lines[proc.lines.length - 1] ?? ''}`);
  }
  const ports = [PORTS.server, PORTS.facilitator, PORTS.forwarder, PORTS.signer];
  const after = lsofListening(ports);
  say(`${label}lsof -nP ${ports.map((p) => `-iTCP:${p}`).join(' ')} -sTCP:LISTEN after the stop: exit ${after.status}, ${after.lines.length} line(s)`);
  for (const line of after.lines) say(`  ${line}`);
  const scan = chain.signer?.lines.find((l) => l.startsWith('[signer] key scan: ')) ?? null;
  return { after, scan };
}
