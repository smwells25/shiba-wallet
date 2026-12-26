// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The settlement signer of slice p32-5d (see README.md in this folder): this
// project's own process, NOT sandboxed, on 127.0.0.1 at one named port. It is
// the only process of the run that holds the company's key. x402's sandboxed
// facilitator reaches it through its wrapper's writeContract (facilitator.mjs),
// which forwards the call and holds no key.
//
//   node signer.mjs --port 4127 --node-url-file <file> --key-file <file> --company-address <0x...>
//     --token <0x...> --payee <0x...> --amount <base units> [--fee-cap <test ETH>] [--max-settlements <1|2>]
//     [--scan-dir <folder>]...
//
// It offers ONE operation, POST /settle: sign and send this
// transferWithAuthorization on this token. In order:
//  1. At start, BEFORE the key file is read, it asks the node which chain it
//     serves (the demonstration's read-only connection, sepolia-node.mjs) and
//     does not start unless it is Ethereum Sepolia.
//  2. It then makes the demonstration's settlement submitter
//     (demo/agent-purchase/shop/settlement-submitter.mjs, unchanged), which
//     checks the key file (a regular file, not a link, the user's own,
//     readable by its owner only, outside the repository or in its secrets
//     folder, one line of 0x and 64 hex digits, a usable key that is not
//     published test material, of the account named with --company-address),
//     asks the chain again and reads the account's balance.
//  3. Before a request's body is read, a request whose Host header is not
//     exactly 127.0.0.1:<port>, or that carries an Origin header, is
//     refused (loopback-policy.mjs: the rule is there for web browsers on
//     this Mac; any other process of this user can still ask the signer,
//     within the rules below). Requests are decided one at a time, in the
//     order they came (signer-policy.mjs, createDecisionQueue); if a
//     decision ever throws, that request and every later one is refused and
//     nothing more is signed in the life of the process.
//     For each request: the request is read strictly (signer-policy.mjs,
//     readSettleRequest: the one function in either form, the one token, no
//     appended data, the run's payee and amount); an authorization already
//     asked for is refused (signer-policy.mjs, createAuthorizationLedger); the
//     call is simulated from the company's account (eth_call) and the token is
//     asked whether the authorization is still unused (authorizationState);
//     only then the submitter is asked to sign and send it. The submitter
//     applies its own rules again (the token, value 0, the strict decoding of
//     the call, the payee, enough of the window left, one transaction at a
//     time, the chain, the fee cap on the worst case of exactly the
//     transaction it signs, the balance, the settlement limit) and its rule
//     for an unknown outcome: after a broadcast whose outcome is unknown it
//     signs and sends nothing more in the life of the process. That rule is
//     the submitter's own, REUSED here unchanged.
//  4. One plain line per decision; never the key. On SIGTERM or SIGINT, with
//     --scan-dir, it reads the key once more and reports whether the key
//     appears (as hex, in any case) in any file under those folders.
//
// What it answers: HTTP 200 and { ok, outcome, transaction?, refusal? }, where
// outcome is "accepted by the node", "unknown" (ok: true, with the hash x402
// then waits for) or "refused" (the submitter's outcomes; since slice p33-21b
// the submitter has no outcome "rejected": an error answer to the broadcast
// is "unknown", so x402 waits for the hash where it used to get a refusal);
// HTTP 403 for a request refused by its Host or Origin header, and 404 for
// anything but POST /settle. Text a caller chose (a path, a function name,
// an address) is printed only quoted with JSON.stringify.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { readNodeAddressFile } from '../../../../demo/agent-purchase/agent/walletconnect-options.mjs';
import { createReadOnlyNode, parseNodeAddress } from '../../../../demo/agent-purchase/shop/sepolia-node.mjs';
import {
  MAX_SETTLEMENTS,
  checkCompanyKeyFile,
  createSettlementSubmitter,
  formatTestEth,
  parseFeeCap,
  parseMaxSettlements,
  DEFAULT_FEE_CAP_WEI,
} from '../../../../demo/agent-purchase/shop/settlement-submitter.mjs';
import { checksum, decodeAuthorizationState, isExecutionRevertError, x402AuthorizationStateCall, toHex } from '../../../../demo/agent-purchase/engine.mjs';
import { FAILED_WHILE_DECIDING, SIGNER_BODY_MAX_BYTES, createAuthorizationLedger, createDecisionQueue, readSettleRequest } from './signer-policy.mjs';
import { loopbackRefusal } from './loopback-policy.mjs';

const HOST = '127.0.0.1';
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function argument(name, fallback = null) {
  const at = process.argv.indexOf(name);
  return at >= 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1] : fallback;
}
function argumentsOf(name) {
  const out = [];
  for (let i = 0; i < process.argv.length - 1; i += 1) if (process.argv[i] === name) out.push(process.argv[i + 1]);
  return out;
}
function notStarted(sentence) {
  console.error(`[signer] NOT STARTED: ${sentence}`);
  process.exit(1);
}

// --- The options (nothing is read or contacted yet).
const port = Number(argument('--port'));
if (!Number.isInteger(port) || port < 1024 || port > 65535) notStarted('--port must be a port number from 1024 to 65535.');
const keyFile = argument('--key-file');
if (typeof keyFile !== 'string' || !path.isAbsolute(keyFile)) notStarted('--key-file must be an absolute path. The key file was not read.');
for (const name of ['--company-address', '--token', '--payee']) {
  if (!ADDRESS.test(argument(name, ''))) notStarted(`${name} must be an address (0x and 40 hex digits). The key file was not read.`);
}
const companyAddress = checksum(argument('--company-address'));
const token = checksum(argument('--token'));
const payee = checksum(argument('--payee'));
const amountText = argument('--amount', '');
if (!/^[1-9][0-9]{0,30}$/.test(amountText)) notStarted('--amount must be the price in base units, a whole number above 0. The key file was not read.');
const amount = BigInt(amountText);
let feeCapWei = DEFAULT_FEE_CAP_WEI;
if (argument('--fee-cap') !== null) {
  const cap = parseFeeCap(argument('--fee-cap'));
  if (!cap.ok) notStarted(`${cap.reason}. The key file was not read.`);
  feeCapWei = cap.wei;
}
let maxSubmissions = MAX_SETTLEMENTS;
if (argument('--max-settlements') !== null) {
  const count = parseMaxSettlements(argument('--max-settlements'));
  if (!count.ok) notStarted(`${count.reason}. The key file was not read.`);
  maxSubmissions = count.count;
}
const scanDirs = argumentsOf('--scan-dir');
if (scanDirs.some((d) => !path.isAbsolute(d))) notStarted('every --scan-dir must be an absolute path. The key file was not read.');
const file = readNodeAddressFile(argument('--node-url-file', ''));
if (!file.ok) notStarted(`--node-url-file: ${file.reason}. The key file was not read.`);
const parsed = parseNodeAddress(file.text);
if (!parsed.ok) notStarted(`--node-url-file: ${parsed.reason}. The key file was not read.`);
const nodeUrl = parsed.url;

// --- 1. The chain, before the key file is read.
const readNode = createReadOnlyNode({ url: nodeUrl });
let wrongChain;
try {
  wrongChain = await readNode.checkChain();
} catch (error) {
  wrongChain = `the node at ${parsed.host} could not say which chain it serves (${error?.message ?? 'error'})`;
}
if (wrongChain) notStarted(`${String(wrongChain).replace(/\.$/, '')}. The key file was not read.`);
console.log(`[signer] the node at ${parsed.host} serves Ethereum Sepolia (asked before the key file is read).`);

// --- 2. The submitter, which reads and checks the key file.
let submitter;
try {
  submitter = await createSettlementSubmitter({
    nodeUrl,
    keyFile,
    expectedAddress: companyAddress,
    token,
    payee,
    feeCapWei,
    maxSubmissions,
    onEvent: (text) => console.log(`[signer] [submitter] ${text}`),
  });
} catch (error) {
  notStarted(String(error?.message ?? error));
}

const ledger = createAuthorizationLedger();
let requests = 0;

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > SIGNER_BODY_MAX_BYTES) over = true;
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}

/** Decides one request. Answers the JSON answer. */
async function settle(text, n) {
  const refused = (refusal) => {
    console.log(`[signer] REFUSED request ${n}: ${refusal}. Nothing was signed or sent.`);
    return { ok: false, outcome: 'refused', refusal: `The signer refused: ${refusal}. Nothing was signed or sent.` };
  };
  if (text === null) return refused(`the request is larger than ${SIGNER_BODY_MAX_BYTES} bytes`);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return refused('the request is not JSON');
  }
  const read = readSettleRequest(body, { token, payee, amount });
  if (!read.ok) return refused(read.refusal);
  const { authorization, form, call } = read;
  const earlier = ledger.earlier(authorization);
  if (earlier) return refused(`the authorization of ${authorization.from} with nonce ${authorization.nonce} was asked for already (request ${earlier} of this signer), and the signer never signs the same authorization twice`);
  ledger.record(authorization, n);
  // The simulation, from the company's account, before anything is signed.
  try {
    await readNode.transport('eth_call', [{ from: submitter.address, to: token, data: call.data, value: '0x0' }, 'latest']);
  } catch (error) {
    if (isExecutionRevertError(error)) return refused(`the simulation of the settlement from the company's account ${submitter.address} reverted (${String(error.message).slice(0, 200)})`);
    return refused(`the node did not answer the simulation (${String(error?.message ?? error).slice(0, 200)})`);
  }
  let used;
  try {
    const state = x402AuthorizationStateCall(token, authorization.from, authorization.nonce);
    used = decodeAuthorizationState(await readNode.transport('eth_call', [{ to: state.to, data: toHex(state.data) }, 'latest']));
  } catch (error) {
    return refused(`the token's authorizationState could not be read (${String(error?.message ?? error).slice(0, 200)})`);
  }
  if (used) return refused(`the token reports the authorization of ${authorization.from} with nonce ${authorization.nonce} as used or cancelled`);
  console.log(
    `[signer] request ${n}: transferWithAuthorization in the ${form} form from x402, payer ${authorization.from}, payee ${authorization.to}, ${authorization.value} base units; ` +
      'the simulation from the company\'s account did not revert and the token reports the authorization unused; asking the submitter to sign and send it in the bytes form.',
  );
  try {
    const hash = await submitter.submit({ to: call.to, data: call.data, value: 0n });
    console.log(`[signer] SENT request ${n}: transaction ${hash}, accepted by the node (settlement ${submitter.submissions} of at most ${submitter.maxSubmissions}).`);
    return { ok: true, outcome: 'accepted by the node', transaction: hash };
  } catch (error) {
    const outcome = error?.settlementOutcome ?? 'refused';
    const hash = error?.transactionHash ?? null;
    if (outcome === 'unknown' && hash) {
      console.log(`[signer] request ${n}: the outcome of transaction ${hash} is UNKNOWN; its hash is handed back so that x402 can look for it. The signer signs and sends nothing more in this process.`);
      return { ok: true, outcome: 'unknown', transaction: hash };
    }
    console.log(`[signer] ${outcome === 'refused' ? 'REFUSED' : outcome.toUpperCase()} request ${n} (the submitter): ${error?.message ?? String(error)}`);
    return { ok: false, outcome, ...(hash ? { transaction: hash } : {}), refusal: String(error?.message ?? error) };
  }
}

// One request at a time, in the order they came; a decision that throws ends all signing in this process.
const decisions = createDecisionQueue(settle, {
  onFailure: (error, _text, n) => {
    const what = String(error?.message ?? error).replace(/[^\x20-\x7e]/g, '?').slice(0, 200);
    console.log(`[signer] FAILED while deciding request ${n} (${JSON.stringify(what)}): ${FAILED_WHILE_DECIDING}. Request ${n} is answered as refused.`);
  },
  onRefusedAfterFailure: (_text, n) => console.log(`[signer] REFUSED request ${n}: ${FAILED_WHILE_DECIDING}. Nothing was signed or sent.`),
});

/** An HTTP method as it may be printed: Node's parser accepts only known methods, but nothing is assumed. */
const printableMethod = (method) => (/^[A-Z]{1,20}$/.test(String(method)) ? String(method) : 'a request whose method is not printed');

const server = http.createServer(async (req, res) => {
  const send = (status, value) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(value));
  };
  // Before anything else, and before the body is read: the Host and Origin rule (loopback-policy.mjs).
  const notLocal = loopbackRefusal(req.rawHeaders, port);
  if (notLocal) {
    console.log(`[signer] REFUSED a request before reading it: ${notLocal}. Nothing was read, asked of the node, signed or sent.`);
    res.writeHead(403, { 'content-type': 'application/json', connection: 'close' });
    res.end(JSON.stringify({ ok: false, outcome: 'refused', refusal: `The signer refused: ${notLocal}. Nothing was read, signed or sent.` }));
    return;
  }
  if (req.method !== 'POST' || req.url !== '/settle') {
    console.log(`[signer] REFUSED ${printableMethod(req.method)} ${JSON.stringify(String(req.url).slice(0, 40))}: the signer offers POST /settle only.`);
    send(404, { ok: false, outcome: 'refused', refusal: 'The signer offers POST /settle only.' });
    return;
  }
  const text = await readBody(req);
  requests += 1;
  send(200, await decisions.ask(text, requests));
});

server.listen(port, HOST, () => {
  const a = server.address();
  console.log(
    `SIGNER READY: listening on ${a.address}:${a.port} (pid ${process.pid}); company account ${submitter.address} holds ${formatTestEth(submitter.balanceAtStart)} test ETH; ` +
      `token ${token}; payee ${payee}; amount ${amount} base units; worst-case fee at most ${formatTestEth(feeCapWei)} test ETH; at most ${maxSubmissions} settlement(s); node at ${parsed.host}`,
  );
});
server.on('error', (error) => notStarted(`it could not listen on ${HOST}:${port} (${error.code ?? 'error'}).`));

/** Every regular file under a folder (links are not followed). */
function filesUnder(dir) {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

/** With --scan-dir: whether the key appears, as hex in any case, in a file under those folders. Answers one sentence. */
function scanForKey() {
  if (scanDirs.length === 0) return 'no folder was named to scan';
  const checked = checkCompanyKeyFile(keyFile, { expectedAddress: companyAddress });
  if (!checked.ok) return `the key file could not be read again for the scan (${checked.reason})`;
  const raw = fs.readFileSync(keyFile);
  const needle = Buffer.from(raw.subarray(2, 66));
  raw.fill(0);
  for (let i = 0; i < needle.length; i += 1) if (needle[i] >= 0x41 && needle[i] <= 0x46) needle[i] += 0x20;
  const files = scanDirs.flatMap((d) => filesUnder(d)).filter((f) => path.resolve(f) !== path.resolve(keyFile));
  const found = [];
  for (const f of files) {
    let bytes;
    try {
      bytes = fs.readFileSync(f);
    } catch {
      continue;
    }
    for (let i = 0; i < bytes.length; i += 1) if (bytes[i] >= 0x41 && bytes[i] <= 0x46) bytes[i] += 0x20;
    if (bytes.indexOf(needle) >= 0) found.push(f);
    bytes.fill(0);
  }
  needle.fill(0);
  return found.length === 0
    ? `the key appears in none of the ${files.length} files under ${scanDirs.join(', ')} (the key file itself excepted)`
    : `THE KEY APPEARS in ${found.length} file(s): ${found.join(', ')}`;
}

const stop = (signal) => {
  let scan;
  try {
    scan = scanForKey();
  } catch (error) {
    scan = `the scan failed (${error?.code ?? 'error'})`;
  }
  console.log(`[signer] key scan: ${scan}`);
  server.close(() => {
    const sent = submitter.transactions.map((t) => `${t.hash} (${t.outcome})`);
    console.log(`[signer] stopped on ${signal}; requests: ${requests}; authorizations tried: ${ledger.size}; transactions signed: ${sent.length}${sent.length ? `: ${sent.join(', ')}` : ''}`);
    process.exit(0);
  });
  server.closeAllConnections?.();
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
// demo:agent-purchase end
