// This project's own facilitator wrapper around x402's REFERENCE facilitator
// packages (@x402/core's x402Facilitator and @x402/evm's ExactEvmScheme, built
// unchanged from x402 commit 60254227619f7a4e9d4462db1d40e31f23f813fa), for
// slice p32-5c (see README.md in this folder).
//
// It is modelled on x402's published example,
// examples/typescript/facilitator/basic/index.ts at that commit, and differs
// from it only as follows (each difference is a condition of the p32-5a
// reading, or of slice p32-5d):
//  - Ethereum Sepolia (eip155:11155111) only, no Solana, no "upto" scheme; a
//    request naming another network is refused by this wrapper before x402's
//    code is asked, and the facilitator does not start unless the node reports
//    Sepolia's chain id.
//  - It listens on 127.0.0.1 only (the example gives no host).
//  - It holds NO key (since slice p32-5d). Its node is the forwarder
//    (forwarder.mjs), which passes reads on to one node and refuses every
//    method that sends or signs; its signer's address is the company's,
//    given in its configuration; and its signer's writeContract only forwards
//    the call x402 hands it to the settlement signer (signer.mjs), a process
//    outside the sandbox, and hands x402 back the transaction hash the signer
//    answers (facilitator-policy.mjs, signerRequest and readSignerAnswer). It
//    does not use viem's writeContract or any local account.
//  - sendTransaction and verifyTypedData refuse: x402's EIP-3009 path uses
//    sendTransaction only to deploy an undeployed smart account through an
//    allow-listed ERC-6492 factory (eip3009.ts lines 525-576), and the list is
//    empty here; it does not call verifyTypedData at all.
//  - One plain line per verification and settlement (payer, payee, amount, the
//    kind of signature, the answer or the transaction), never a key.
//
// It is run only inside the macOS sandbox of this slice, from a copy in the
// run folder, with its configuration file as the one argument:
//   node facilitator.mjs <run folder>/p32-5d/config/facilitator.json
// Its sandbox profile lets it accept connections on its own port and connect
// to the forwarder's port and the signer's port only.

import fs from 'node:fs';
import express from 'express';
import { x402Facilitator } from '@x402/core/facilitator';
import { toFacilitatorEvmSigner } from '@x402/evm';
import { ExactEvmScheme } from '@x402/evm/exact/facilitator';
import { createPublicClient, defineChain, http } from 'viem';
import { SEPOLIA, bodyRefusal, chainIdRefusal, networkRefusal, readSignerAnswer, settleLine, signerRequest, verifyLine } from './facilitator-policy.mjs';

const configFile = process.argv[2];
if (!configFile) {
  console.error('usage: node facilitator.mjs <config.json>');
  process.exit(2);
}
const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
const HOST = '127.0.0.1';

const chain = defineChain({
  id: SEPOLIA.chainId,
  name: 'Ethereum Sepolia (through the forwarder of this run)',
  nativeCurrency: { name: 'test ETH', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [config.nodeUrl] } },
});
const client = createPublicClient({ chain, transport: http(config.nodeUrl, { timeout: 15_000, retryCount: 0 }), pollingInterval: 500 });

// The chain first: the facilitator does not start for a node that is not Sepolia's.
const reported = await client.request({ method: 'eth_chainId' });
const wrongChain = chainIdRefusal(reported);
if (wrongChain) {
  console.error(`[facilitator] ${wrongChain}`);
  process.exit(1);
}
if (typeof config.signerAddress !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(config.signerAddress)) {
  console.error('[facilitator] the configuration names no signer address; the facilitator does not start');
  process.exit(1);
}

function refuseAlways(name, why) {
  return async () => {
    console.log(`[facilitator] REFUSED ${name}: ${why}`);
    throw new Error(`${name} is not available in this facilitator: ${why}`);
  };
}

/** This wrapper's writeContract: forwards the call to the settlement signer and hands back its transaction hash. */
async function writeContract(args) {
  let request;
  try {
    request = signerRequest(args);
  } catch (error) {
    console.log(`[facilitator] REFUSED before asking the signer: ${error.message}`);
    throw error;
  }
  const response = await fetch(`${config.signerUrl}/settle`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(config.signerTimeoutMs),
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  try {
    const hash = readSignerAnswer(response.status, body);
    console.log(`[facilitator] the signer settled ${args.functionName} on ${args.address} (its outcome: ${body.outcome}), transaction ${hash}`);
    return hash;
  } catch (error) {
    console.log(`[facilitator] the signer did not settle: ${error.message.split('\n')[0].slice(0, 400)}`);
    throw error;
  }
}

const signer = toFacilitatorEvmSigner(
  {
    address: config.signerAddress,
    getCode: (args) => client.getCode(args),
    readContract: (args) => client.readContract({ ...args, args: args.args || [] }),
    verifyTypedData: refuseAlways('verifyTypedData', 'the EIP-3009 path of x402 does not use it'),
    writeContract,
    sendTransaction: refuseAlways('sendTransaction', 'no ERC-6492 factory is allowed, so nothing is ever deployed'),
    waitForTransactionReceipt: (args) => client.waitForTransactionReceipt(args),
  },
  { confirmationTimeoutMs: config.confirmationTimeoutMs },
);

const facilitator = new x402Facilitator();
facilitator.register(SEPOLIA.caip2, new ExactEvmScheme(signer, { eip6492AllowedFactories: [] }));

const app = express();
app.use(express.json());

/** The checks of x402's example (basic/index.ts lines 156-198), with this wrapper's network refusal first. */
function preCheck(req, res, failure) {
  const bad = bodyRefusal(req.body);
  if (bad) {
    res.status(400).json({ error: bad });
    return false;
  }
  const otherNetwork = networkRefusal(req.body.paymentRequirements);
  if (otherNetwork) {
    console.log(`[facilitator] REFUSED: ${otherNetwork}`);
    res.status(400).json({ error: otherNetwork });
    return false;
  }
  const { paymentPayload, paymentRequirements } = req.body;
  const supportedKind = facilitator
    .getSupported()
    .kinds.some((kind) => kind.x402Version === paymentPayload.x402Version && kind.scheme === paymentRequirements.scheme && kind.network === paymentRequirements.network);
  if (!supportedKind) {
    res.json(failure);
    return false;
  }
  const payloadField = paymentPayload.payload;
  if (paymentRequirements.scheme === 'exact' && paymentRequirements.network.startsWith('eip155:') && !('authorization' in payloadField) && !('permit2Authorization' in payloadField)) {
    res.status(400).json({ error: 'paymentPayload.payload must include authorization or permit2Authorization' });
    return false;
  }
  return true;
}

app.post('/verify', async (req, res) => {
  if (!preCheck(req, res, { isValid: false, invalidReason: 'unsupported_scheme' })) return;
  try {
    const response = await facilitator.verify(req.body.paymentPayload, req.body.paymentRequirements);
    console.log(verifyLine(req.body, response));
    res.json(response);
  } catch (error) {
    console.log(`[facilitator] verify error: ${error instanceof Error ? error.message.split('\n')[0] : 'unknown error'}`);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
  }
});

app.post('/settle', async (req, res) => {
  if (!preCheck(req, res, { success: false, errorReason: 'unsupported_scheme', transaction: '', network: req.body?.paymentRequirements?.network || 'unknown' })) return;
  try {
    const response = await facilitator.settle(req.body.paymentPayload, req.body.paymentRequirements);
    console.log(settleLine(req.body, response));
    res.json(response);
  } catch (error) {
    console.log(`[facilitator] settle error: ${error instanceof Error ? error.message.split('\n')[0] : 'unknown error'}`);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
  }
});

app.get('/supported', (req, res) => {
  try {
    res.json(facilitator.getSupported());
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
  }
});

const server = app.listen(config.port, HOST, () => {
  const a = server.address();
  console.log(
    `FACILITATOR READY: listening on ${a.address}:${a.port} (pid ${process.pid}); holds no key; signer ${config.signerAddress} at ${config.signerUrl}; ` +
      `node ${config.nodeUrl} (the forwarder; the node reports chain id ${BigInt(reported)}); network ${SEPOLIA.caip2}; ` +
      'ERC-6492 factories allowed: none; sendTransaction: refused',
  );
});
const stop = (signal) => {
  server.close(() => {
    console.log(`[facilitator] stopped on ${signal}`);
    process.exit(0);
  });
  server.closeAllConnections?.();
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
