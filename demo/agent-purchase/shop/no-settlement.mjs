// Path 2's "settlement submitter" for a run with the real wallet that was
// started without --settle: one that NEVER submits.
//
// It was made in slice 6c of phase 31, before the company's real submitter
// existed. The real submitter (settlement-submitter.mjs, step 8 of phase 31)
// has existed since slice p31-8a, and a run uses it only with --settle. A run
// without --settle still lets the presenter see the wallet's ERC-3009 card
// and sign it, and lets the shop verify the signature and make its trial run
// (an eth_call, which changes nothing), but the shop stops there. Two things
// make a settlement impossible:
//
//  1. The shop sees `neverSubmits` and refuses the order with
//     NOT_SUBMITTED_SENTENCE right after the trial run, before it would call
//     submit (shop.mjs, acceptAuthorization).
//  2. submit() itself only throws. This object holds no key and no
//     connection, so it has nothing to submit with.
//
// The node the shop reads in such a run (sepolia-node.mjs) refuses every
// method that sends a transaction, so nothing else in the run can submit one
// either.

/** The sentence the shop ends a Path 2 order with in a run that does not settle. */
export const NOT_SUBMITTED_SENTENCE =
  'This run does not settle: it was started without --settle, so the signed authorisation was not submitted to the token and no test USDC moved. ' +
  'The company\'s settlement submitter exists, and a run started with --settle uses it. ' +
  'The authorisation stays in this process only and lapses when its time window closes.';

/**
 * @param {{ address: string }} options the account the shop's trial run is made from (an eth_call needs a sender;
 *   transferWithAuthorization does not depend on who sends it). The run passes the company's payee.
 */
export function createNoSettlement({ address }) {
  return {
    description: 'no settlement submitter: Path 2 stops after the signature is verified and tried, and nothing is submitted',
    address,
    neverSubmits: true,
    notSubmittedSentence: NOT_SUBMITTED_SENTENCE,
    /** How many times something tried to submit (it must stay 0). */
    attempts: 0,
    async submit() {
      this.attempts += 1;
      const error = new Error(NOT_SUBMITTED_SENTENCE);
      error.notSubmitted = true;
      throw error;
    },
  };
}
