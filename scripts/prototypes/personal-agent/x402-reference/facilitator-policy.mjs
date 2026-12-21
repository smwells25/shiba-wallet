// This project's own rules for the facilitator wrapper of slice p32-5c (see
// README.md in this folder). Plain Node, no third-party code: the wrapper
// (facilitator.mjs) imports these functions, and the offline check
// (check-x402-reference.mjs) tests them without loading any of x402's
// packages.
//
// What the rules are, and why (the reading of x402's reference facilitator in
// phase 32, slice p32-5a, found each one missing from its published example):
//  - The settlement key comes from a FILE inside the run folder, readable by
//    its owner only, never from an environment variable or the command line.
//  - The facilitator serves one network, the one it was started for, and
//    refuses any other by its id before x402's code is asked.
//  - Before anything is signed, the worst-case fee of a settlement (its gas
//    limit times its maximum fee per gas) must be at or below a cap, and the
//    number of settlements signed in this process must be below a limit.
//  - It signs one kind of transaction only: transferWithAuthorization on the
//    one token it was started for, with no data appended. Nothing else can be
//    sent through it (no general "send a transaction").
//  - It prints one plain line per verification and per settlement, never a
//    key.

import fs from 'node:fs';
import path from 'node:path';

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
 * Reads the settlement key from its file, with these rules, and answers it as
 * 0x-hex. Throws with a sentence (which never contains the key) when a rule
 * fails:
 *  - the path is absolute and the file lies inside `runDir` (after resolving
 *    every link of both), and the file itself is not a link;
 *  - only the owner may read or write it (no permission bit for the group or
 *    others: mode & 0o077 is 0);
 *  - it holds exactly "0x" and 64 hex digits, with at most one line ending.
 */
export function readKeyFile(file, runDir) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('The key file must be given by an absolute path.');
  if (typeof runDir !== 'string' || !path.isAbsolute(runDir)) throw new Error('The run folder must be given by an absolute path.');
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    throw new Error(`The key file cannot be read (${error.code ?? 'error'}).`);
  }
  if (stat.isSymbolicLink()) throw new Error('The key file is a link; it must be a plain file inside the run folder.');
  if (!stat.isFile()) throw new Error('The key file is not a plain file.');
  const realRun = fs.realpathSync(runDir);
  const realFile = fs.realpathSync(file);
  if (!realFile.startsWith(realRun + path.sep)) throw new Error('The key file lies outside the run folder.');
  if ((stat.mode & 0o077) !== 0) {
    throw new Error(`The key file may be read by others (mode ${(stat.mode & 0o777).toString(8)}); it must be readable by its owner only (0600).`);
  }
  const text = fs.readFileSync(realFile, 'utf8');
  const match = /^(0x[0-9a-fA-F]{64})\r?\n?$/.exec(text);
  if (!match) throw new Error('The key file does not hold exactly one key (0x and 64 hex digits).');
  return match[1].toLowerCase();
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
 * The guard on everything the wrapper signs.
 *
 * @param {object} options
 * @param {string} options.token the one token whose transferWithAuthorization may be sent
 * @param {bigint} options.maxFeeWei the most a settlement may cost at worst (gas limit x max fee per gas)
 * @param {number} options.maxSettlements how many settlements this process may sign in all
 */
export function createSettlementGuard({ token, maxFeeWei, maxSettlements }) {
  if (typeof token !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(token)) throw new Error('The guard needs the token address.');
  if (typeof maxFeeWei !== 'bigint' || maxFeeWei <= 0n) throw new Error('The fee cap must be a positive number of wei.');
  if (!Number.isSafeInteger(maxSettlements) || maxSettlements < 0) throw new Error('The settlement limit must be a whole number.');
  let signed = 0;
  return {
    get signed() {
      return signed;
    },
    maxFeeWei,
    maxSettlements,
    /**
     * The refusal of a call the wrapper never signs, or null: another
     * function, another contract, data appended to the call, or a settlement
     * beyond the limit.
     */
    callRefusal({ address, functionName, dataSuffix }) {
      if (functionName !== SETTLEMENT_FUNCTION) return `The facilitator wrapper signs ${SETTLEMENT_FUNCTION} only, not ${String(functionName)}.`;
      if (typeof address !== 'string' || address.toLowerCase() !== token.toLowerCase()) {
        return `The facilitator wrapper sends ${SETTLEMENT_FUNCTION} to the token ${token} only, not to ${String(address)}.`;
      }
      if (dataSuffix !== undefined && dataSuffix !== null && dataSuffix !== '0x') return 'The facilitator wrapper appends no data to a settlement call.';
      if (signed >= maxSettlements) {
        return `The facilitator wrapper has signed ${signed} settlement${signed === 1 ? '' : 's'}, the limit for this run; it signs no more.`;
      }
      return null;
    },
    /** The refusal of a fee above the cap, or null. gas and maxFeePerGas are bigints. */
    feeRefusal(gas, maxFeePerGas) {
      if (typeof gas !== 'bigint' || typeof maxFeePerGas !== 'bigint' || gas <= 0n || maxFeePerGas <= 0n) {
        return 'The facilitator wrapper could not work out the worst-case fee of the settlement.';
      }
      const worst = gas * maxFeePerGas;
      if (worst > maxFeeWei) {
        return `The settlement's worst-case fee is ${formatEth(worst)} test ETH (a gas limit of ${gas} at most ${maxFeePerGas} wei per gas), above the cap of ${formatEth(maxFeeWei)} test ETH. Nothing was signed or sent.`;
      }
      return null;
    },
    /** Counts one settlement as signed. Called after both refusals were null, just before signing. */
    take() {
      signed += 1;
      return signed;
    },
  };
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
