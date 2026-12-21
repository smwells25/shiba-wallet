// This project's own rules for the facilitator wrapper of slices p32-5c and
// p32-5d (see README.md in this folder). Plain Node, no third-party code: the
// wrapper (facilitator.mjs) imports these functions, and the offline check
// (check-x402-reference.mjs and check-x402-chain.mjs) tests them without
// loading any of x402's packages. This file is copied into the run folder with the wrapper and runs
// inside its sandbox, so it imports nothing of this repository.
//
// What the rules are, and why (the reading of x402's reference facilitator in
// phase 32, slice p32-5a, found each one missing from its published example):
//  - The facilitator serves one network, the one it was started for, and
//    refuses any other by its id before x402's code is asked.
//  - It holds NO key (since slice p32-5d). Its signer's writeContract only
//    forwards the call x402 hands it to the settlement signer (signer.mjs, a
//    process outside the sandbox), as JSON (serializeContractArgs), and reads
//    the signer's answer strictly (readSignerAnswer). The signer applies every
//    rule on what may be signed: the one function, the one token, no appended
//    data, the payee and the amount, the fee cap, the settlement limit, one
//    signature per authorization (signer-policy.mjs and the demonstration's
//    settlement submitter).
//  - It prints one plain line per verification and per settlement, never a
//    key.

/** The one network of this slice: Ethereum Sepolia, by its CAIP-2 id and chain id. */
export const SEPOLIA = Object.freeze({ caip2: 'eip155:11155111', chainId: 11155111, chainIdHex: '0xaa36a7' });

/** The only token function the wrapper signs a transaction for. */
export const SETTLEMENT_FUNCTION = 'transferWithAuthorization';

/** One unit of test ETH in wei. */
const WEI_PER_ETH = 10n ** 18n;

/** Writes an amount of wei as test ETH, with every digit kept. */
export function formatEth(wei) {
  const negative = wei < 0n;
  const abs = negative ? -wei : wei;
  const fraction = (abs % WEI_PER_ETH).toString().padStart(18, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${abs / WEI_PER_ETH}${fraction ? `.${fraction}` : ''}`;
}

/**
 * The wrapper's own refusal of a request for another network, or null. Asked
 * before x402's code sees the request.
 */
export function networkRefusal(paymentRequirements, network = SEPOLIA.caip2) {
  const asked = paymentRequirements?.network;
  if (asked === network) return null;
  return `This facilitator serves only ${network}; the request names ${typeof asked === 'string' ? asked : 'no network'}.`;
}

/**
 * The wrapper's own refusal of a node that reports another chain, or null.
 * Asked once at start; the facilitator does not start when it is not null.
 */
export function chainIdRefusal(reportedHex, expected = SEPOLIA) {
  if (typeof reportedHex === 'string' && /^0x[0-9a-fA-F]+$/.test(reportedHex) && BigInt(reportedHex) === BigInt(expected.chainId)) return null;
  return `The node reports chain id ${JSON.stringify(reportedHex)}, not ${expected.chainId} (${expected.caip2}); the facilitator does not start.`;
}

/**
 * Writes the arguments x402 hands writeContract as JSON values, for the
 * request to the signer: a bigint becomes its decimal digits, a number stays a
 * number, a string stays a string. Anything else is refused.
 */
export function serializeContractArgs(args) {
  if (!Array.isArray(args)) throw new Error('The arguments of the call are not a list.');
  return args.map((value, i) => {
    if (typeof value === 'bigint') return value.toString(10);
    if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
    if (typeof value === 'string') return value;
    throw new Error(`Argument ${i} of the call is neither a whole number nor a string.`);
  });
}

/**
 * The request the wrapper's writeContract sends the signer: the members x402
 * gave it (eip3009-utils.ts lines 447-453 at x402 commit 6025422) except the
 * ABI, which the signer does not take (it knows the one function itself).
 */
export function signerRequest({ address, functionName, args, dataSuffix }) {
  return { address, functionName, args: serializeContractArgs(args), ...(dataSuffix === undefined ? {} : { dataSuffix }) };
}

/**
 * Reads the signer's answer strictly. Answers the transaction hash to hand
 * back to x402 (also for an outcome that is unknown, so that x402 looks for
 * that transaction), or throws an Error with the signer's refusal.
 */
export function readSignerAnswer(status, body) {
  if (status !== 200 || body === null || typeof body !== 'object') throw new Error(`The settlement signer answered HTTP ${status} without a readable answer; nothing is known to be signed.`);
  if (body.ok === true && typeof body.transaction === 'string' && /^0x[0-9a-fA-F]{64}$/.test(body.transaction) && (body.outcome === 'accepted by the node' || body.outcome === 'unknown')) {
    return body.transaction;
  }
  const refusal = typeof body.refusal === 'string' ? body.refusal.slice(0, 600) : 'no reason given';
  throw new Error(`The settlement signer did not settle (${typeof body.outcome === 'string' ? body.outcome.slice(0, 40) : 'no outcome'}): ${refusal}`);
}

/** The kind of signature a payment carries, for the log line: "65 bytes" or "<n> bytes, longer than 65". */
export function signatureKind(signature) {
  if (typeof signature !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(signature)) return 'not 0x-hex';
  const bytes = (signature.length - 2) / 2;
  if (bytes === 65) return '65 bytes';
  return `${bytes} bytes, ${bytes > 65 ? 'longer' : 'shorter'} than 65`;
}

/** The fields of an exact EIP-3009 payment the log line names, or nulls. */
function paymentFacts(body) {
  const auth = body?.paymentPayload?.payload?.authorization;
  return {
    payer: typeof auth?.from === 'string' ? auth.from : null,
    payee: typeof auth?.to === 'string' ? auth.to : null,
    amount: typeof auth?.value === 'string' ? auth.value : null,
    signature: signatureKind(body?.paymentPayload?.payload?.signature),
  };
}

/** One plain line for a verification: who pays whom how much, the signature's kind and the answer. */
export function verifyLine(body, response) {
  const f = paymentFacts(body);
  const outcome = response?.isValid ? 'valid' : `NOT valid: ${response?.invalidReason ?? 'no reason given'}${response?.invalidMessage ? ` (${String(response.invalidMessage).split('\n')[0].slice(0, 160)})` : ''}`;
  return `[facilitator] verify: payer ${f.payer}, payee ${f.payee}, amount ${f.amount} base units, signature ${f.signature}: ${outcome}`;
}

/** One plain line for a settlement: the same facts, and the transaction or the reason. */
export function settleLine(body, response) {
  const f = paymentFacts(body);
  const outcome = response?.success
    ? `settled in transaction ${response.transaction}`
    : `NOT settled: ${response?.errorReason ?? 'no reason given'}${response?.errorMessage ? ` (${String(response.errorMessage).split('\n')[0].slice(0, 200)})` : ''}${response?.transaction ? `, transaction ${response.transaction}` : ''}`;
  return `[facilitator] settle: payer ${f.payer}, payee ${f.payee}, amount ${f.amount} base units, signature ${f.signature}: ${outcome}`;
}

/**
 * The request-body checks of x402's published example facilitator
 * (examples/typescript/facilitator/basic/index.ts lines 156-171 at x402
 * commit 6025422), unchanged in meaning: answers the 400 error text or null.
 */
export function bodyRefusal(body) {
  const { paymentPayload, paymentRequirements } = body ?? {};
  if (!paymentPayload || !paymentRequirements) return 'Missing paymentPayload or paymentRequirements';
  const p = paymentPayload.payload;
  if (typeof p !== 'object' || p === null || Array.isArray(p)) return 'paymentPayload.payload must be an object';
  return null;
}
