// A STAND-IN for the company's settlement submitter (Path 2, x402).
//
// In x402 the company submits the user's signed transfer authorisation to the
// token itself and pays the network fee. The shop does not sign anything: it
// is given a submitter, an object with two members, and calls it once the
// payment has been verified and simulated:
//
//   {
//     address: string,                      // the account that sends the transaction
//     submit(call): Promise<string>,        // call = { to, data, value } as 0x-hex strings;
//                                           // resolves with the transaction hash
//   }
//
// The real submitter (step 8 of phase 31) is shop/settlement-submitter.mjs: it
// signs with the company's throwaway key, read from a file outside the
// repository, and only a run with --settle loads it. This stand-in only asks
// the stand-in chain to record the transaction. It holds no key of any kind.

import { labelAddress } from './chain.mjs';

/** @param {import('./chain.mjs').StandInChain} chain */
export function createStandInSubmitter(chain, { address = labelAddress('stand-in company submitter') } = {}) {
  const submitted = [];
  return {
    description: 'stand-in settlement submitter: records the transaction on the stand-in chain; holds no key',
    address,
    submitted,
    async submit(call) {
      const hash = chain.sendTransaction(address, call);
      submitted.push({ call, hash });
      return hash;
    },
  };
}
