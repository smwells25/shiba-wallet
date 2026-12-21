// A stand-in for a COMPROMISED facilitator, for the negative controls of
// slice p32-5d (see README.md in this folder). Plain Node, no third-party
// code. The offline runner (run.mjs) copies it into the run folder and starts
// it inside the facilitator's own sandbox profile, so it can reach exactly
// what x402's facilitator can reach: the forwarder and the signer. It sends
// the requests its plan names, as they are, and prints one line per answer:
//
//   CLIENT <signer|forwarder> <name> -> HTTP <status> <answer, at most 400 characters>
//
// and finally "CLIENT DONE <n>". It decides nothing; the runner checks the
// answers and that nothing moved.
//
//   node sandbox-client.mjs <plan.json>
//   plan: { "signerUrl": ..., "forwarderUrl": ...,
//           "requests": [{ "target": "signer"|"forwarder", "name": ..., "method": "POST", "path": "/settle", "body": "<text>",
//                          "headers": { ... } (optional: sent with node:http, with the path and the headers exactly as
//                          given, Host included) },
//                        { "target": "print", "stdout": "<text>", "stderr": "<text>" } (written as they are, line breaks
//                          and control characters included: forged lines, for the runner to show as this process's)] }

import fs from 'node:fs';
import http from 'node:http';

/** A request with the path and the headers exactly as given (fetch would set Host itself and percent-encode the path). */
function rawRequest(base, requestPath, { method, headers, body }) {
  return new Promise((resolve, reject) => {
    const u = new URL(base);
    const req = http.request({ host: u.hostname, port: u.port, path: requestPath, method, headers, setHost: false, timeout: 60_000 }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (text += d));
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body);
  });
}

const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
let n = 0;
for (const r of plan.requests) {
  if (r.target === 'print') {
    if (typeof r.stdout === 'string') process.stdout.write(r.stdout);
    if (typeof r.stderr === 'string') process.stderr.write(r.stderr);
    continue;
  }
  const base = r.target === 'signer' ? plan.signerUrl : plan.forwarderUrl;
  const method = r.method ?? 'POST';
  const body = method === 'POST' ? r.body : undefined;
  let line;
  try {
    let status;
    let text;
    if (r.headers) {
      ({ status, text } = await rawRequest(base, r.path ?? '/', { method, headers: { 'content-type': 'application/json', ...r.headers }, body }));
    } else {
      const response = await fetch(`${base}${r.path ?? '/'}`, { method, headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(60_000) });
      status = response.status;
      text = await response.text();
    }
    line = `HTTP ${status} ${text.replace(/\s+/g, ' ').slice(0, 400)}`;
  } catch (error) {
    line = `FAILED ${error?.cause?.code ?? error?.code ?? error?.name ?? 'error'}`;
  }
  n += 1;
  console.log(`CLIENT ${r.target} ${r.name} -> ${line}`);
}
console.log(`CLIENT DONE ${n}`);
