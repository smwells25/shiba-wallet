// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// This project's own rules for the settlement signer of slice p32-5d (see
// README.md in this folder). Plain Node and the wallet's engine, no
// third-party code: the signer (signer.mjs) imports these, and the offline
// check (check-x402-chain.mjs) tests them, and the signer itself, on
// 127.0.0.1.
//
// The signer offers ONE operation: sign and send this transferWithAuthorization
// on this token. What the facilitator wrapper asks for is exactly what x402's
// reference facilitator hands its signer's writeContract
// (mechanisms/evm/src/exact/facilitator/eip3009-utils.ts lines 440-454 at x402
// commit 6025422): the token's address, the function's name, its arguments,
// and a dataSuffix. readSettleRequest reads that request strictly and refuses
// anything else, before anything is asked of the node.
//
// The two forms of the function (eip3009-utils.ts lines 335-361):
//  - nine arguments, (from, to, value, validAfter, validBefore, nonce, v, r, s),
//    which x402 uses for a 65-byte signature (a regular account's);
//  - seven arguments, (from, to, value, validAfter, validBefore, nonce, bytes
//    signature), which it uses for every other signature (a smart account's).
// The signer sends the SEVEN-argument form in both cases. For the nine-argument
// form it writes the signature as r || s || v, which is what the token's own
// (v, r, s) function builds before it checks the signature (circlefin
// stablecoin-evm at 574b947, EIP3009.sol lines 84-104, `abi.encodePacked(r, s,
// v)`, as stand-in-node.mjs in this folder records). The demonstration's
// company settled the seven-argument form on Ethereum Sepolia for a smart
// account (phase 31) and for a regular account's 65-byte signature (phase 32,
// pass p32-3c). Its settlement submitter reads the call back strictly with the
// engine's decodeX402SettlementCall, which knows only this form.

import { checksum, toBytes, toHex, x402SettlementCall } from '../../../../demo/agent-purchase/engine.mjs';

/** The one function the signer signs a transaction for. */
export const SETTLEMENT_FUNCTION = 'transferWithAuthorization';

/** The members of a request to the signer, and nothing else. */
export const SETTLE_MEMBERS = Object.freeze(['address', 'functionName', 'args', 'dataSuffix']);

/** The largest request body the signer reads, in bytes. A smart account's signature is a few hundred bytes. */
export const SIGNER_BODY_MAX_BYTES = 16 * 1024;

/** The longest signature the seven-argument form may carry, in bytes. */
export const SIGNATURE_MAX_BYTES = 4096;

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const WORD = /^0x[0-9a-fA-F]{64}$/;
const UINT = /^(0|[1-9][0-9]{0,77})$/;
const TWO_256 = 2n ** 256n;

/**
 * Reads a request to the signer strictly. Answers
 *   { ok: true, form, authorization, signature, call }
 * where form is "(v, r, s)" or "bytes", authorization is the EIP-3009
 * authorization (addresses checksummed, numbers as decimal strings, the nonce
 * in lower case), signature the bytes the seven-argument form carries, and
 * call the settlement call to the token, of value 0, in the seven-argument
 * form ({ to, value, data } with data as 0x-hex); or { ok: false, refusal }.
 *
 * @param {unknown} body the parsed JSON body
 * @param {{ token: string, payee: string, amount: bigint }} run the one token, the payee and the amount this run sells for
 */
export function readSettleRequest(body, { token, payee, amount }) {
  const no = (refusal) => ({ ok: false, refusal });
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return no('the request is not a JSON object');
  const extra = Object.keys(body).filter((k) => !SETTLE_MEMBERS.includes(k));
  if (extra.length > 0) return no(`the request has members the signer does not take: ${extra.map((k) => JSON.stringify(k)).join(', ')}`);
  if (body.functionName !== SETTLEMENT_FUNCTION) return no(`the signer signs ${SETTLEMENT_FUNCTION} only, not ${JSON.stringify(String(body.functionName)).slice(0, 80)}`);
  if (typeof body.address !== 'string' || !ADDRESS.test(body.address) || body.address.toLowerCase() !== token.toLowerCase()) {
    return no(`the signer sends ${SETTLEMENT_FUNCTION} to the token ${token} only, not to ${JSON.stringify(String(body.address)).slice(0, 60)}`);
  }
  if (body.dataSuffix !== undefined && body.dataSuffix !== null && body.dataSuffix !== '0x') return no('the signer appends no data to a settlement call');
  const args = body.args;
  if (!Array.isArray(args) || (args.length !== 7 && args.length !== 9)) {
    return no(`the call must have 7 arguments (the bytes form) or 9 (the (v, r, s) form), not ${Array.isArray(args) ? args.length : 'none'}`);
  }
  const [from, to, value, validAfter, validBefore, nonce] = args;
  if (typeof from !== 'string' || !ADDRESS.test(from)) return no('the payer (argument 0) is not an address');
  if (typeof to !== 'string' || !ADDRESS.test(to)) return no('the recipient (argument 1) is not an address');
  for (const [i, v, name] of [
    [2, value, 'value'],
    [3, validAfter, 'validAfter'],
    [4, validBefore, 'validBefore'],
  ]) {
    if (typeof v !== 'string' || !UINT.test(v) || BigInt(v) >= TWO_256) return no(`${name} (argument ${i}) is not a whole number of at most 256 bits written in decimal`);
  }
  if (typeof nonce !== 'string' || !WORD.test(nonce)) return no('the nonce (argument 5) is not 32 bytes of hex');
  let signature;
  let form;
  if (args.length === 7) {
    const sig = args[6];
    if (typeof sig !== 'string' || !/^0x([0-9a-fA-F]{2})+$/.test(sig) || (sig.length - 2) / 2 > SIGNATURE_MAX_BYTES) {
      return no(`the signature (argument 6) is not 1 to ${SIGNATURE_MAX_BYTES} bytes of hex`);
    }
    signature = toBytes(sig);
    form = 'bytes';
  } else {
    const [v, r, s] = args.slice(6);
    if (v !== 27 && v !== 28) return no('v (argument 6) is not 27 or 28');
    if (typeof r !== 'string' || !WORD.test(r) || typeof s !== 'string' || !WORD.test(s)) return no('r and s (arguments 7 and 8) are not 32 bytes of hex each');
    signature = new Uint8Array(65);
    signature.set(toBytes(r), 0);
    signature.set(toBytes(s), 32);
    signature[64] = v;
    form = '(v, r, s)';
  }
  if (to.toLowerCase() !== payee.toLowerCase()) return no(`the authorization pays ${checksum(to)}, not ${checksum(payee)}, the payee this run sells for`);
  if (BigInt(value) !== amount) return no(`the authorization is for ${value} base units, not ${amount}, the price this run sells at`);
  const authorization = { from: checksum(from), to: checksum(to), value, validAfter, validBefore, nonce: nonce.toLowerCase() };
  const built = x402SettlementCall(token, authorization, signature);
  return { ok: true, form, authorization, signature, call: { to: built.to, value: built.value, data: toHex(built.data) } };
}

/** The key under which an authorization is remembered: its payer and its nonce, which the token uses once. */
export function authorizationKey(authorization) {
  return `${authorization.from.toLowerCase()}:${authorization.nonce.toLowerCase()}`;
}

/**
 * The signer's record of every authorization it was asked to settle and
 * went on to try (after readSettleRequest held). An authorization is
 * recorded BEFORE the node is asked anything about it, and is never
 * forgotten in the life of the process, so the signer never signs the same
 * authorization twice, whatever became of the first attempt.
 */
export function createAuthorizationLedger() {
  const seen = new Map();
  return {
    /** Answers the earlier attempt's number, or 0 when the authorization is new. */
    earlier(authorization) {
      return seen.get(authorizationKey(authorization)) ?? 0;
    },
    /** Records an authorization under the number of the request that asked for it. */
    record(authorization, requestNumber) {
      seen.set(authorizationKey(authorization), requestNumber);
      return seen.size;
    },
    get size() {
      return seen.size;
    },
  };
}

/** What the signer answers once it has failed while deciding a request. */
export const FAILED_WHILE_DECIDING = 'the signer failed while deciding; nothing more is signed in this process';

/**
 * The signer's queue of decisions: one request is decided at a time, in the
 * order the requests came, and a decision that throws (which no rule of the
 * signer is meant to do) puts the signer in a failed state, like the
 * submitter's rule after an unknown outcome: that request and every later
 * one is answered as refused with FAILED_WHILE_DECIDING, and `decide` is
 * never called again. The queue itself never rejects, so every request gets
 * an answer.
 *
 * @param {(...args: unknown[]) => Promise<object>} decide the decision of one request; answers the JSON answer
 * @param {object} [hooks]
 * @param {(error: unknown, ...args: unknown[]) => void} [hooks.onFailure] told once, when a decision throws
 * @param {(...args: unknown[]) => void} [hooks.onRefusedAfterFailure] told of each later request
 */
export function createDecisionQueue(decide, { onFailure = () => {}, onRefusedAfterFailure = () => {} } = {}) {
  let tail = Promise.resolve();
  let failed = false;
  const refusal = () => ({ ok: false, outcome: 'refused', refusal: `The signer refused: ${FAILED_WHILE_DECIDING}.` });
  const quietly = (fn, ...args) => {
    try {
      fn(...args);
    } catch {
      // A hook that throws must not leave a request without an answer.
    }
  };
  return {
    get failed() {
      return failed;
    },
    /** Queues one request; answers its JSON answer, after every earlier request's. */
    ask(...args) {
      const answer = tail.then(async () => {
        if (failed) {
          quietly(onRefusedAfterFailure, ...args);
          return refusal();
        }
        try {
          return await decide(...args);
        } catch (error) {
          failed = true;
          quietly(onFailure, error, ...args);
          return refusal();
        }
      });
      tail = answer;
      return answer;
    },
  };
}
// demo:agent-purchase end
