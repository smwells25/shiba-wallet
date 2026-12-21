// This project's own facilitator wrapper around x402's REFERENCE facilitator
// packages (@x402/core's x402Facilitator and @x402/evm's ExactEvmScheme, built
// unchanged from x402 commit 60254227619f7a4e9d4462db1d40e31f23f813fa), for
// slice p32-5c (see README.md in this folder).
//
// It is modelled on x402's published example,
// examples/typescript/facilitator/basic/index.ts at that commit, and differs
// from it only as follows (each difference is a condition of the p32-5a
// reading):
//  - Ethereum Sepolia (eip155:11155111) only, no Solana, no "upto" scheme; a
//    request naming another network is refused by this wrapper before x402's
//    code is asked, and the facilitator does not start unless the node reports
//    Sepolia's chain id.
//  - It listens on 127.0.0.1 only (the example gives no host).
//  - The key comes from a file inside the run folder, readable by its owner
//    only (facilitator-policy.mjs, readKeyFile), never from an environment
//    variable or a .env file.
//  - The signer's writeContract is this wrapper's own: it signs only
//    transferWithAuthorization on the one token, works out the worst-case fee
//    and refuses one above the cap, and refuses after the settlement limit,
//    all BEFORE anything is signed. It encodes the call with viem's
//    encodeFunctionData, signs it with viem's local account and hands it to
//    the node with eth_sendRawTransaction; it does not use viem's
//    writeContract, so viem's own gas and fee defaults are not involved.
//  - sendTransaction and verifyTypedData refuse: x402's EIP-3009 path uses
//    sendTransaction only to deploy an undeployed smart account through an
//    allow-listed ERC-6492 factory (eip3009.ts lines 525-576), and the list is
//    empty here; it does not call verifyTypedData at all.
//  - One plain line per verification and settlement (payer, payee, amount, the
//    kind of signature, the answer or the transaction), never a key.
//
// It is run only inside the macOS sandbox of this slice, from a copy in the
// run folder, with its configuration file as the one argument:
//   node facilitator.mjs <run folder>/p32-5c/config/facilitator.json

import fs from 'node:fs';
import express from 'express';
import { x402Facilitator } from '@x402/core/facilitator';
import { toFacilitatorEvmSigner } from '@x402/evm';
import { ExactEvmScheme } from '@x402/evm/exact/facilitator';
import { createPublicClient, defineChain, encodeFunctionData, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  SEPOLIA,
  bodyRefusal,
  chainIdRefusal,
  createSettlementGuard,
  formatEth,
  networkRefusal,
  readKeyFile,
  settleLine,
  verifyLine,
} from './facilitator-policy.mjs';

const configFile = process.argv[2];
if (!configFile) {
  console.error('usage: node facilitator.mjs <config.json>');
  process.exit(2);
}
const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
const HOST = '127.0.0.1';

const chain = defineChain({
  id: SEPOLIA.chainId,
  name: 'Ethereum Sepolia (served by the stand-in node of this run)',
  nativeCurrency: { name: 'test ETH', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [config.nodeUrl] } },
});
const client = createPublicClient({ chain, transport: http(config.nodeUrl, { timeout: 15_000, retryCount: 0 }), pollingInterval: 500 });

// The chain first: no key is read for a node that is not Sepolia's.
const reported = await client.request({ method: 'eth_chainId' });
const wrongChain = chainIdRefusal(reported);
if (wrongChain) {
  console.error(`[facilitator] ${wrongChain}`);
  process.exit(1);
}

const account = privateKeyToAccount(readKeyFile(config.keyFile, config.runDir));
const guard = createSettlementGuard({ token: config.token, maxFeeWei: BigInt(config.maxFeeWei), maxSettlements: config.maxSettlements });

function refuseAlways(name, why) {
  return async () => {
    console.log(`[facilitator] REFUSED ${name}: ${why}`);
    throw new Error(`${name} is not available in this facilitator: ${why}`);
  };
}

/** This wrapper's writeContract: the only way anything is signed. */
async function writeContract(args) {
  const refusal = guard.callRefusal(args);
  if (refusal) {
    console.log(`[facilitator] REFUSED before signing: ${refusal}`);
    throw new Error(refusal);
  }
  const data = encodeFunctionData({ abi: args.abi, functionName: args.functionName, args: args.args });
  const estimate = BigInt(await client.request({ method: 'eth_estimateGas', params: [{ from: account.address, to: args.address, data }] }));
  // A margin of one fifth over the node's estimate; the stand-in's figures are made up.
  const gas = estimate + estimate / 5n;
  const block = await client.request({ method: 'eth_getBlockByNumber', params: ['latest', false] });
  const baseFee = BigInt(block.baseFeePerGas);
  const maxPriorityFeePerGas = BigInt(await client.request({ method: 'eth_maxPriorityFeePerGas' }));
  const maxFeePerGas = baseFee * 2n + maxPriorityFeePerGas;
  const feeRefusal = guard.feeRefusal(gas, maxFeePerGas);
  if (feeRefusal) {
    console.log(`[facilitator] REFUSED before signing: ${feeRefusal}`);
    throw new Error(`The facilitator wrapper refused to sign: ${feeRefusal}`);
  }
  const nonce = Number(BigInt(await client.request({ method: 'eth_getTransactionCount', params: [account.address, 'pending'] })));
  const count = guard.take();
  const serializedTransaction = await account.signTransaction({
    type: 'eip1559',
    chainId: SEPOLIA.chainId,
    nonce,
    to: args.address,
    data,
    value: 0n,
    gas,
    maxFeePerGas,
    maxPriorityFeePerGas,
  });
  const hash = await client.request({ method: 'eth_sendRawTransaction', params: [serializedTransaction] });
  console.log(
    `[facilitator] signed and sent settlement ${count} of at most ${guard.maxSettlements}: ${args.functionName} on ${args.address}, ` +
      `selector ${data.slice(0, 10)}, nonce ${nonce}, gas limit ${gas}, at most ${maxFeePerGas} wei per gas ` +
      `(worst case ${formatEth(gas * maxFeePerGas)} test ETH), transaction ${hash}`,
  );
  return hash;
}

const signer = toFacilitatorEvmSigner(
  {
    address: account.address,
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
    `FACILITATOR READY: listening on ${a.address}:${a.port} (pid ${process.pid}); signer ${account.address}; ` +
      `network ${SEPOLIA.caip2} (the node reports chain id ${BigInt(reported)}); ` +
      `fee cap ${formatEth(guard.maxFeeWei)} test ETH per settlement; at most ${guard.maxSettlements} settlements; ` +
      'ERC-6492 factories allowed: none; sendTransaction: refused',
  );
});
const stop = (signal) => {
  server.close(() => {
    console.log(`[facilitator] stopped on ${signal}; settlements signed: ${guard.signed}`);
    process.exit(0);
  });
  server.closeAllConnections?.();
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
