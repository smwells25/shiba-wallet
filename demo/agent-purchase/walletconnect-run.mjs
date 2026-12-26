// A run with the real wallet (slice 6c): the shop on this Mac reads a real
// Ethereum Sepolia node, and Scout puts its requests to Shiba Wallet on the
// phone (or the emulator) over WalletConnect.
//
// run.mjs calls runWithWalletConnect after checking every option; the checks
// call it with the stand-in WalletConnect client and the stand-in chain, so
// that the whole run, from the pairing link to the end of the session, is
// exercised with no network. Everything that reaches outside this process is
// injected: the client factory, the node and the shop's port.
//
// Path 2 settles only when the caller passes `createSettlement`, which
// run.mjs does only with --settle (step 8: the company's real submitter,
// shop/settlement-submitter.mjs, which this file never imports). Without it
// the shop is given the no-settlement submitter (shop/no-settlement.mjs), and
// the shop's node connection refuses every method that sends a transaction
// (shop/sepolia-node.mjs), exactly as in slice 6c.

import { createShop } from './shop/shop.mjs';
import { createNoSettlement, NOT_SUBMITTED_SENTENCE } from './shop/no-settlement.mjs';
import { formatUnits } from './shop/catalogue.mjs';
import { createAgentBody } from './agent/body.mjs';
import { refusalForBrain, runAgent } from './agent/loop.mjs';
import { PAYER_KINDS, STATUS_POLLS, TIME_LIMITS, connectWalletConnectWallet, requestExpirySeconds } from './agent/walletconnect-wallet.mjs';
import { PAYMENT_SEARCH, createPaymentSearch } from './agent/payment-search.mjs';
import { SETTLEMENT_WAIT, X402_TIME_LIMIT } from './agent/walletconnect-options.mjs';
import { addUsage, noUsage, orderSummaryLines, usageText } from './task.mjs';
import { formatRfc3339Utc } from './engine.mjs';

/** How often Path 1's payment is handed in again while the shop's node cannot see it yet. */
export const HAND_IN_WAIT = Object.freeze({ attempts: 10, intervalMs: 3000 });

/**
 * The bounds of the search for a Path 1 payment whose answer from the wallet
 * was lost (phase 32, slice p32-7e; agent/payment-search.mjs, where they and
 * their reasons are).
 */
export { PAYMENT_SEARCH };

/**
 * The closing line of a Path 1 purchase whose payment answer was lost (phase
 * 32, slice p32-7e), from the body's record of its search (body.mjs,
 * findLostPayment) and how the order ended. Answers null when no payment
 * answer was lost. The three endings the slice was asked for read:
 *  - found and handed in: "... found the payment on the network (transaction
 *    <hash>, block <n>), handed it in, and the shop completed order <id> with
 *    a receipt." or, when the shop did not complete it, the shop's reason,
 *    quoted;
 *  - no payment found: the body's headline ("..., and no matching payment
 *    was found on the network by <time> (<n> lookup(s)).") and what to look
 *    for;
 *  - the node could not be asked: the body's headline ("..., and the node
 *    could not be asked whether the payment was made: ...") and what to look
 *    for.
 * The other endings (several matches, an interruption, no node) read the
 * same way, with their own headline.
 *
 * @param {object | null} search an entry of body.paymentSearches
 * @param {string} result the purchase's result in the run ("completed", "stopped", ...)
 * @param {{ state?: string, reason?: string | null } | null} shopOrder the shop's record of the order
 */
export function lostPaymentLine(search, result, shopOrder) {
  if (!search) return null;
  if (search.ended === 'found' && result === 'completed') {
    return (
      `  [run] ${search.lostShort}, but the program found the payment on the network (transaction ${search.transaction}, block ${search.block}), ` +
      `handed it in, and the shop completed order ${search.orderId} with a receipt.`
    );
  }
  if (search.ended === 'found') {
    const why = shopOrder?.reason ? `the shop's reason, quoted: ${JSON.stringify(shopOrder.reason)}` : `the shop's order is ${JSON.stringify(shopOrder?.state ?? 'not known to the run')}`;
    return (
      `  [run] ${search.lostShort}; the program found the payment on the network (transaction ${search.transaction}, block ${search.block}), ` +
      `but order ${search.orderId} did not complete (${why}). The payment was made all the same: it is on the network.`
    );
  }
  return (
    `  [run] ${search.headline} ${search.howToCheck} Nothing more is asked of the wallet, and this run's shop stops when the run ends, ` +
    `so a payment included after that cannot complete order ${search.orderId}.`
  );
}

/** Waits `ms`, or less when the signal is aborted. */
function pause(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', done);
      resolve();
    }
    signal?.addEventListener?.('abort', done, { once: true });
  });
}

/**
 * A run with --settle (since slice p32-3d; before it, only the trial of a lost
 * answer, --trial-cut-broadcast), after Scout has stopped while the shop's
 * Path 2 order still waits for its settlement transaction (an unknown
 * outcome of the broadcast, or an inclusion slower than the shop's own wait):
 * keeps looking for that transaction by its hash, through the shop's own
 * lookup (shop.mjs, lookForSettlement: one eth_getTransactionReceipt, and the
 * shop's own checks of a receipt it finds), at the interval and within the
 * bounds of `wait` (SETTLEMENT_WAIT). Only reads: nothing is signed or sent.
 * Prints one line before and one line after, each marked `[label]` ("trial"
 * in the trial, "run" otherwise), and answers what happened:
 *
 *   { ended, lookups, failedLookups, state, transaction, block, receiptId, reason, validBefore, deadline, at }
 *
 * where `ended` is "found" (the shop paid or refused the order), "window
 * closed" (not found, and the last lookup was made after validBefore plus the
 * margin), "lookups used up" (not found, before that moment) or "interrupted".
 *
 * A transaction the shop has found included, but whose block it could not
 * yet read the token's state at (shop.mjs, settlementOf's `includedIn`;
 * phase 33, slice p33-22c), is not bounded by the authorisation's window:
 * the window decides only whether a transaction can still be included. The
 * run then keeps asking until the shop pays or refuses the order, its
 * questions run out or it is interrupted, and says that the order is
 * neither paid nor refused; it never says such a transaction was not found
 * or that the order can no longer be paid. `includedIn` is in the answer.
 */
async function waitForSettlement({ shop, orderId, clock, print, flushShop, signal, wait, label }) {
  // Awaited: an outside shop (the outsideShop option) answers by asking it over HTTP.
  const first = await shop.settlementOf(orderId);
  const { transaction, validBefore } = first;
  const deadline = validBefore + wait.marginSeconds;
  const sleep = wait.sleep ?? ((ms) => pause(ms, signal));
  const includedIn = (facts) => (typeof facts?.includedIn === 'string' ? facts.includedIn : null);
  const lookup = `${shop.lookupDescription ?? "the shop's own lookup"}: one question to the node every ${Math.round(wait.intervalMs / 1000)} seconds, at most ${wait.maxLookups} questions`;
  if (includedIn(first) !== null) {
    print(
      `  [${label}] Scout has stopped, but the shop's order ${orderId} is not settled yet: its settlement transaction ${transaction} was included in block ${includedIn(first)}, but the shop could not yet read the token's state of the authorisation as of that block. ` +
        `The run keeps asking (${lookup}) until the shop pays or refuses the order; the authorisation's window does not end this, because the transaction is already included. Nothing is signed or sent again.`,
    );
  } else {
    print(
      `  [${label}] Scout has stopped, but the shop's order ${orderId} still waits for the settlement transaction ${transaction}. ` +
        `The run keeps looking for it by its hash (${lookup}) ` +
        `until it is found or until ${formatRfc3339Utc(deadline)}, ${wait.marginSeconds} seconds after the authorisation's window closes at ${formatRfc3339Utc(validBefore)}. Nothing is signed or sent again.`,
    );
  }
  let lookups = 0;
  let failedLookups = 0;
  let seen = first;
  let ended;
  for (;;) {
    if (signal?.aborted) {
      ended = 'interrupted';
      break;
    }
    lookups += 1;
    try {
      seen = await shop.lookForSettlement(orderId);
    } catch {
      // A question the node did not answer: counted, and asked again at the next interval.
      failedLookups += 1;
    }
    if (seen.state !== 'settling') {
      ended = 'found';
      break;
    }
    if (clock() > deadline && includedIn(seen) === null) {
      ended = 'window closed';
      break;
    }
    if (lookups >= wait.maxLookups) {
      ended = 'lookups used up';
      break;
    }
    await sleep(wait.intervalMs);
  }
  flushShop();
  const at = clock();
  const asked = `${lookups} question(s) by its hash${failedLookups ? `, ${failedLookups} of which the node did not answer` : ''}`;
  if (ended === 'found' && (seen.state === 'paid' || seen.state === 'receipt issued')) {
    print(`  [${label}] Found after ${asked}: the settlement transaction ${transaction} was included in block ${seen.block}, and the shop paid order ${orderId} (receipt ${seen.receiptId}).`);
  } else if (ended === 'found') {
    print(`  [${label}] Found after ${asked}, but the shop did not pay order ${orderId}: ${seen.reason}`);
  } else if (includedIn(seen) !== null) {
    print(
      `  [${label}] Included, not confirmed: the settlement transaction ${transaction} was included in block ${includedIn(seen)}, but after ${asked}, the last at ${formatRfc3339Utc(at)}, ` +
        `the shop still could not read the token's state of the authorisation as of that block (the last reason: ${seen.unconfirmed ?? 'not given'}), so order ${orderId} is neither paid nor refused. ` +
        `The run ${ended === 'interrupted' ? 'was interrupted' : 'used up its questions'}. Look the hash up on Ethereum Sepolia. It is never sent again.`,
    );
  } else if (ended === 'window closed') {
    print(
      `  [${label}] Not found: the shop did not find the settlement transaction ${transaction} after ${asked}, the last at ${formatRfc3339Utc(at)}, after the authorisation's window closed at ${formatRfc3339Utc(validBefore)}. ` +
        'The token refuses the authorisation from then on: a transaction included now fails at the token and still costs the company its fee, ' +
        `so order ${orderId} can no longer be paid.`,
    );
  } else {
    print(
      `  [${label}] Not found yet: the run ${ended === 'interrupted' ? 'was interrupted' : 'used up its questions'} after ${asked}, the last at ${formatRfc3339Utc(at)}, before the authorisation's window closes at ${formatRfc3339Utc(validBefore)}. ` +
        'The transaction may still be included: look its hash up on Ethereum Sepolia. It is never sent again.',
    );
  }
  return {
    ended,
    lookups,
    failedLookups,
    state: seen.state,
    transaction,
    block: seen.block,
    receiptId: seen.receiptId,
    reason: seen.reason,
    includedIn: includedIn(seen),
    validBefore,
    deadline,
    at,
  };
}

/** Path 2's time limit in a run with the real wallet (its bounds and their reasons: agent/walletconnect-options.mjs). */
export { X402_TIME_LIMIT };

/**
 * The Path 1 lines on the phone (phase 32, slice p32-6g, from pass p32-1h's
 * finding 3; since slice p32-7b the app has no switch for them). Read from
 * app/src: on a test network the readiness table allows
 * (agentPurchaseDemoActive in app/src/demo/agent-purchase/gate.ts; the run's
 * connection is on Ethereum Sepolia, and the app's parseTypedDataV4 in
 * app/src/wallet/walletconnect.ts refuses typed data whose domain names
 * another network than the active one), the approval's card is APPROVAL_CARD_TITLE
 * with the explanation APPROVAL_CARD_DOES_NOT_PAY
 * (app/src/demo/agent-purchase/approval-card.ts); the generic card of
 * app/src/wallet/typed-data-summary.ts, titled "Typed data: " and the
 * primary type (PersonalAgentApproval, PERSONAL_AGENT_APPROVAL_PRIMARY_TYPE
 * of the engine), appears in its place only where the card's summariser
 * answers null: on a network the readiness table does not allow, or for a
 * request the engine does not read as an approval (or that lacks a field the
 * card shows). The
 * payment line paymentLineMatches of app/src/demo/agent-purchase/payment-line.ts
 * is drawn by SendCallsAnnotations in app/src/components/WcApprovalSheet.tsx,
 * directly after the account rows. A line that differs, or a payment already
 * made, is a warning box in its place; with no approval signed on the
 * connection there is no line.
 */
export const PATH1_APPROVAL_HINT =
  'On the phone: the "Sign typed data" sheet. On a test network its card is "Purchase approval (personal agent, demonstration)", ' +
  'with Bark & Mortar\'s terms as rows (item, quantity, price, token contract, payee, "Approval valid until", order id) and the ' +
  'sentence "Signing approves this purchase on these terms. It does not pay. ..."; the generic card "Typed data: PersonalAgentApproval", ' +
  'whose rows are the message\'s fields as they are, would mean the app did not read the request as a purchase approval. Check them, ' +
  'then tap "Sign" (or "Reject").';

export const PATH1_PAYMENT_HINT =
  'On the phone: the "Batch request (1 call)" sheet: one transfer of test USDC to the company\'s payee, with the network fee. ' +
  'Directly under the account rows: "This payment matches the purchase you approved on this connection: <amount> to <payee>. Item, as the request names it: <item>" ' +
  '(a warning in its place says how the payment differs, or that it was already paid; no line means the app knows of no approval ' +
  'signed on this connection). Check it, then tap "Approve & send batch" (or "Reject").';

/**
 * What the presenter sees on the phone for each request (from
 * app/src/components/WcApprovalSheet.tsx and the app's English strings).
 * With the regular account as the payer (payer 'regular', Path 2 only) the
 * typed-data sheet is the same one, but its account row reads "Signing
 * account" with the regular account's name and short address
 * (SigningAccountRows in WcApprovalSheet.tsx; the label is made in
 * WalletConnectContext.tsx with accountLabel of app/src/wallet/accounts.ts),
 * where a smart-account connection shows "Signing smart account" and
 * "Owner (signs)". The ERC-3009 card's "From" row is the account's full
 * address, not its name (signerRows in app/src/wallet/typed-data-summary.ts).
 * The regular payer's sheet was seen so on the Android emulator in pass
 * p32-3c (docs/phases/phase-32.md), with the fingerprint asked before the
 * signature.
 */
export function phoneHint(method, pathNumber, settles = false, payer = 'smart') {
  if (method === 'eth_signTypedData_v4' && pathNumber === 2 && payer === 'regular') {
    return (
      'On the phone: the "Sign typed data" sheet, below the line that the dApp\'s origin is UNVERIFIED: "From dApp", one row "Signing account" naming the regular account ' +
      '(for example "Account 1 (0x1234…abcd)") and no smart-account rows; then the card "Token transfer authorization (ERC-3009)", whose "From" row is the regular account\'s full address (not its name), ' +
      'with the window ("Usable after", "Usable before") and the nonce, the warning that the signature moves tokens, the line that the recipient is a regular account with no contract code, and "Exactly what is signed". ' +
      (settles
        ? 'Tap "Sign" and pass the fingerprint to authorise the payment from the regular account, which the company then settles with a real transaction (or "Reject").'
        : 'Tap "Sign" and pass the fingerprint to see the rest of Path 2 (this run does not settle it), or "Reject".')
    );
  }
  if (method === 'eth_signTypedData_v4' && pathNumber === 1) return PATH1_APPROVAL_HINT;
  if (method === 'eth_signTypedData_v4' && settles) {
    return 'On the phone: the "Sign typed data" sheet, summarised as "Token transfer authorization (ERC-3009)" with the warning that the signature moves tokens. Tap "Sign" to authorise the payment, which the company then settles with a real transaction (or "Reject").';
  }
  if (method === 'eth_signTypedData_v4') {
    return 'On the phone: the "Sign typed data" sheet, summarised as "Token transfer authorization (ERC-3009)" with the warning that the signature moves tokens. Tap "Sign" to see the rest of Path 2 (this run does not settle it), or "Reject".';
  }
  if (method === 'wallet_sendCalls') return PATH1_PAYMENT_HINT;
  if (method === 'wallet_getCallsStatus') return 'The wallet answers this by itself; nothing is shown on the phone.';
  return null;
}

/**
 * @param {object} options
 * @param {Array<1|2>} options.paths
 * @param {(pathNumber: 1|2) => object} options.makeBrain a brain for one purchase
 * @param {(pathNumber: 1|2) => string} options.taskFor the task in words
 * @param {() => Promise<{ client: object, relayHost?: string }>} options.createClient makes WalletConnect's client
 * @param {{ transport: Function, host: string, checkChain: () => Promise<string | null> }} options.node the read-only node
 * @param {string} options.token
 * @param {string} options.payee
 * @param {string | null} [options.expectedAccount]
 * @param {boolean} [options.keepSession] leave the session for a later run (only with a state folder)
 * @param {boolean} [options.reuseStored] use a session kept by an earlier run
 * @param {AbortSignal} [options.signal] the interruption (Ctrl-C)
 * @param {(line: string) => void} options.print
 * @param {(link: string) => Promise<void>} options.showPairingLink
 * @param {() => number} [options.clock]
 * @param {number} [options.port]
 * @param {object} [options.limits] TIME_LIMITS (the checks pass shorter ones)
 * @param {object} [options.statusPolls]
 * @param {object} [options.handInWait]
 * @param {(n: number) => Uint8Array} [options.randomBytes]
 * @param {((options: { onEvent: (text: string) => void }) => Promise<object>) | null} [options.createSettlement] makes the
 *   company's real settlement submitter (run.mjs passes one with --settle only), whose lines go to `onEvent`, printed
 *   in order with the shop's; without it Path 2 is never settled
 * @param {number} [options.x402TimeLimitSeconds] Path 2's time limit (X402_TIME_LIMIT)
 * @param {boolean} [options.summary] print, at the end, the plain facts of every purchase (task.mjs,
 *   orderSummaryLines); run.mjs asks for it with the model brain
 * @param {object | null} [options.walletTrial] a wallet trial (trials/wallet-trial.mjs, createWalletTrial), which
 *   run.mjs makes only with --wallet-trial: it alters one request at the wallet seam, and its verdict decides the
 *   exit code. Without it nothing below differs from a run without trials.
 * @param {'smart' | 'regular'} [options.payer] the kind of account Scout pays with: the smart account (the default)
 *   or, with --payer regular (Path 2 only), the regular account; the connection then proposes the one signature,
 *   and asks the node for the code at the connected account (agent/walletconnect-wallet.mjs)
 * @param {boolean} [options.cutBroadcastTrial] true only with --trial-cut-broadcast (run.mjs): the company's
 *   settlement submitter was made with the connection cut when the node begins to answer its broadcast, and the
 *   trial's verdict (cutBroadcastVerdict) decides the exit code
 * @param {{ intervalMs: number, marginSeconds: number, maxLookups: number, sleep?: (ms: number) => Promise<void> }} [options.settlementWait]
 *   with createSettlement: when Scout stops while the shop's Path 2 order still waits for its settlement
 *   transaction, the run keeps looking for it by its hash within these bounds (waitForSettlement); SETTLEMENT_WAIT
 *   unless a check passes a shorter one
 * @param {{ attempts: number, intervalMs: number } | null} [options.shopReceiptWait] the shop's own wait for a
 *   settlement to be included (shop.mjs, receiptWait); the shop's default unless a check passes a shorter one
 * @param {{ attempts: number, intervalMs: number, sleep?: (ms: number) => Promise<void> } | null} [options.shopStateReadWait]
 *   the shop's attempts to read the token's state as of the block that included a settlement (shop.mjs,
 *   stateReadWait); the shop's default (STATE_READ_WAIT) unless a check passes one that does not wait
 * @param {object} [options.paymentSearchOptions] the bounds of the search for a Path 1 payment whose answer was lost
 *   (PAYMENT_SEARCH; the checks pass shorter ones and a sleep that moves their clock); the search reads the node of
 *   `node`, and the request's lifetime is requestExpirySeconds(limits.userRequestMs)
 * @param {object | null} [options.outsideShop] (phase 32, slice p32-5d) a shop that is NOT this run's own: Scout
 *   buys from the shop at outsideShop.listen()'s URL instead of the demonstration's shop, which is then not made
 *   (scripts/prototypes/personal-agent/x402-reference/outside-shop.mjs makes one for x402's reference server). It
 *   has the members of createShop's answer that this function reads: listen, describeLines (printed in place of the
 *   shop's own lines), shop, company, token, payee, tokenFacts, path2Unavailable, settlementOf and
 *   lookForSettlement (either may answer a promise), orders and close, lookupDescription (the words for its
 *   lookup in the bounded wait's first line, in place of "the shop's own lookup"), and `settles`: true when the outside shop
 *   settles Path 2 itself, which turns on the settling run's phone lines and its bounded wait. With it this run
 *   makes no settlement submitter, so createSettlement, a wallet trial and the trial of a lost answer are refused,
 *   and so is Path 1. Without it nothing below differs from a run without the option.
 *
 * A brain that reports token figures (the model brain's `usage`) has them
 * printed after its purchase ("Model usage for this purchase: …") and, added
 * up, at the very end of the run ("Model usage for the whole run: …"), also
 * when a purchase or the run ended early or in an error.
 * @returns {Promise<{ exitCode: number, outcomes: object[], wallet: object | null, shop: object | null, settlement: object }>}
 */
/** wei as test ETH in decimal. */
function formatTestEthText(wei) {
  return formatUnits(wei, 18);
}

/**
 * The verdict of the trial of a lost broadcast answer (--trial-cut-broadcast).
 * It went as it should only when all of these hold: the company's submitter
 * signed exactly one transaction and broadcast it once; the broadcast ended
 * with an outcome that is not known (the trial's cut, sepolia-sending-node.mjs);
 * the submitter took its "outcome unknown" path and signed and sent nothing
 * more; and the shop then found the transaction by its hash and paid the
 * order. Every other ending says what happened and is not a success of the
 * trial: in particular a transaction that was never found shows the
 * submitter's lost-answer path, but not a transaction included after its
 * answer was lost. Answers { asItShould, sentence }.
 *
 * @param {{ transactions: object[], methodsSent?: string[], broadcastTrial?: { outcome: string, reason: string } | null }} settlement
 * @param {{ order?: string | null, settlementWait?: object | null } | null} outcome the purchase's outcome in the run
 * @param {{ settlementOf?: Function, orders?: Function } | null} shop
 */
export function cutBroadcastVerdict(settlement, outcome, shop) {
  const sent = settlement.transactions;
  const cut = settlement.broadcastTrial ?? null;
  const broadcasts = (settlement.methodsSent ?? []).filter((m) => m === 'eth_sendRawTransaction').length;
  const orderId = outcome?.order ?? null;
  const facts = orderId && typeof shop?.settlementOf === 'function' ? shop.settlementOf(orderId) : null;
  if (sent.length === 0) {
    const order = orderId && shop ? shop.orders().find((o) => o.order_id === orderId) : null;
    return {
      asItShould: false,
      sentence:
        "The trial of a lost broadcast answer did not run: the company's submitter signed no transaction in this run" +
        (order?.reason ? ` (the shop's order ended: ${order.reason})` : '') +
        '. Nothing was sent to the node.',
    };
  }
  const [first] = sent;
  if (sent.length !== 1 || broadcasts !== 1 || !cut) {
    return {
      asItShould: false,
      sentence: `The trial of a lost broadcast answer did not go as it should: ${sent.length} transaction(s) signed, ${broadcasts} broadcast(s), outcome "${first.outcome}". Look the hash ${first.hash} up on Ethereum Sepolia.`,
    };
  }
  if (first.outcome === 'not sent') {
    return {
      asItShould: false,
      sentence:
        `The trial of a lost broadcast answer did not run: the company's submitter signed one transaction, ${first.hash}, but no byte of it left this Mac (${cut.reason}). ` +
        'Nothing was sent to the node, nothing was signed again, and the shop refused the order; the authorisation was not used.',
    };
  }
  if (first.outcome !== 'unknown') {
    return {
      asItShould: false,
      sentence: `The trial of a lost broadcast answer did not go as it should: the broadcast of ${first.hash} ended with the outcome "${first.outcome}", not an unknown one. Look the hash up on Ethereum Sepolia.`,
    };
  }
  const path =
    `the company's submitter signed one transaction, ${first.hash}, and broadcast it once; the broadcast ended so: ${cut.reason}. ` +
    'The submitter took its "outcome unknown" path and signed and sent nothing more. Whether the network had taken the transaction could then be learned only by looking for its hash';
  const state = facts?.state ?? null;
  if (state === 'paid' || state === 'receipt issued') {
    return {
      asItShould: true,
      sentence: `The trial of a lost broadcast answer went as it should: ${path}, and the shop found it included in block ${facts.block} and paid order ${facts.orderId} (receipt ${facts.receiptId}).`,
    };
  }
  const half = `The trial of a lost broadcast answer did not show all it is for. The submitter's lost-answer path went as it should: ${path}`;
  if (state === 'refused') {
    return { asItShould: false, sentence: `${half}. The shop found the transaction, but refused order ${facts.orderId}: ${facts.reason}` };
  }
  const wait = outcome?.settlementWait ?? null;
  if (state === 'settling' && typeof facts?.includedIn === 'string') {
    return {
      asItShould: false,
      sentence:
        `${half}, and the shop found it included in block ${facts.includedIn}, but could not read the token's state of the authorisation as of that block, ` +
        `so order ${facts.orderId} is neither paid nor refused. Look the hash up on Ethereum Sepolia.`,
    };
  }
  if (state === 'settling' && wait?.ended === 'window closed') {
    return {
      asItShould: false,
      sentence:
        `${half}, and the transaction was not found (${wait.lookups} question(s) by its hash, the last at ${formatRfc3339Utc(wait.at)}, after the authorisation's window closed at ${formatRfc3339Utc(wait.validBefore)}). ` +
        `So a transaction included after its answer was lost was not shown. Order ${facts.orderId} can no longer be paid.`,
    };
  }
  if (state === 'settling') {
    return {
      asItShould: false,
      sentence:
        `${half}, and the transaction was not found while the run looked` +
        (wait ? ` (${wait.lookups} question(s) by its hash, the last at ${formatRfc3339Utc(wait.at)}, before the authorisation's window closes at ${formatRfc3339Utc(wait.validBefore)})` : '') +
        '. So a transaction included after its answer was lost was not shown. It may still be included: look the hash up on Ethereum Sepolia.',
    };
  }
  return {
    asItShould: false,
    sentence: `${half}, but how the shop's order ended is not known to the run (its state: ${state === null ? 'no order' : `"${state}"`}). Look the hash up on Ethereum Sepolia.`,
  };
}

export async function runWithWalletConnect({
  paths,
  makeBrain,
  taskFor,
  createClient,
  node,
  token,
  payee,
  expectedAccount = null,
  keepSession = false,
  reuseStored = false,
  signal = null,
  print,
  showPairingLink,
  clock = () => Math.floor(Date.now() / 1000),
  port = 0,
  limits = TIME_LIMITS,
  statusPolls = STATUS_POLLS,
  handInWait = HAND_IN_WAIT,
  randomBytes,
  createSettlement = null,
  x402TimeLimitSeconds = X402_TIME_LIMIT.defaultSeconds,
  summary = false,
  walletTrial = null,
  cutBroadcastTrial = false,
  settlementWait = SETTLEMENT_WAIT,
  shopReceiptWait = null,
  shopStateReadWait = null,
  payer = 'smart',
  outsideShop = null,
  paymentSearchOptions = PAYMENT_SEARCH,
}) {
  if (!PAYER_KINDS.includes(payer)) throw new Error(`The payer is the smart or the regular account, not ${JSON.stringify(payer)}.`);
  if (outsideShop !== null) {
    if (createSettlement !== null) throw new Error('A run against an outside shop makes no settlement submitter of its own: the outside shop settles, or nothing does.');
    if (walletTrial !== null || cutBroadcastTrial) throw new Error('A wallet trial and the trial of a lost answer need the demonstration\'s own shop; a run against an outside shop takes neither.');
    if (paths.includes(1)) throw new Error('A run against an outside shop buys by Path 2 (x402) only.');
  }
  if (payer === 'regular' && paths.includes(1)) {
    throw new Error('The regular account pays by Path 2 only: Path 1 pays with wallet_sendCalls, which the app does not offer on a connection made as the regular account.');
  }
  if (!Number.isInteger(x402TimeLimitSeconds) || x402TimeLimitSeconds < X402_TIME_LIMIT.minSeconds || x402TimeLimitSeconds > X402_TIME_LIMIT.maxSeconds) {
    throw new Error(`Path 2's time limit must be from ${X402_TIME_LIMIT.minSeconds} to ${X402_TIME_LIMIT.maxSeconds} seconds.`);
  }
  const settles = createSettlement !== null || outsideShop?.settles === true;
  // Without --settle: the submitter that never submits, as in slice 6c. An
  // outside shop is given none: it is not this run's to give.
  let settlement = settles || outsideShop !== null ? null : createNoSettlement({ address: payee });
  const outcomes = [];
  /** The brains that report token figures, each with whether its purchase's line was printed. */
  const counted = [];
  /** Every call of every purchase, for the summary (also of a purchase that ended in an error). */
  const histories = [];
  const reportsUsage = (brain) => typeof brain?.usage === 'object' && brain.usage !== null;
  let shop = null;
  let wallet = null;
  const shopLines = [];
  const flushShop = () => {
    for (const line of shopLines.splice(0)) print(line);
  };
  // The company's submitter's lines: the shop's lines so far first, so that
  // the shop's "verified" line comes before the company's "Signed" line, in
  // the order in which they happened (the shop's lines wait in shopLines).
  const companyLine = (text) => {
    flushShop();
    print(`      [company] ${text}`);
  };
  const stopped = (reason) => {
    flushShop();
    print(`Not completed: ${reason}`);
    return 1;
  };

  async function main() {
    let code = 0;
    // 1. The node, then the shop, which reads the token through it.
    print(`Asking the node at ${node.host} which chain it serves.`);
    const wrongChain = await node.checkChain();
    if (wrongChain) return stopped(wrongChain);
    print('The node serves Ethereum Sepolia.');
    if (createSettlement !== null) {
      // The company's settlement submitter, before WalletConnect is started:
      // it opens its own node connection and asks it which chain it serves.
      print("Preparing the company's settlement submitter (its own connection to the node).");
      try {
        settlement = await createSettlement({ onEvent: companyLine });
      } catch (error) {
        return stopped(`The company's settlement submitter could not be prepared: ${error?.message ?? String(error)}`);
      }
      print(`The company's account ${settlement.address} holds ${formatTestEthText(settlement.balanceAtStart)} test ETH for fees.`);
      print(`  Each settlement's worst-case fee may be at most ${formatTestEthText(settlement.feeCapWei)} test ETH; at most ${settlement.maxSubmissions} settlement(s) in this run.`);
    }
    shop =
      outsideShop ??
      (await createShop({
        chain: { chainId: 11155111n, transport: node.transport },
        token,
        payee,
        clock,
        settlement,
        x402MaxTimeoutSeconds: x402TimeLimitSeconds,
        ...(shopReceiptWait ? { receiptWait: shopReceiptWait } : {}),
        ...(shopStateReadWait ? { stateReadWait: shopStateReadWait } : {}),
        onEvent: ({ order, text }) => shopLines.push(`      [shop] ${order ? `${order}: ` : ''}${text}`),
      }));
    const { url } = await shop.listen(port);
    if (outsideShop) {
      for (const line of outsideShop.describeLines()) print(line);
    } else {
      print(`Shop: ${shop.shop} (${shop.company}), listening on ${url} (loopback only; the presenter's page is ${url}/ while the run lasts).`);
      print(`Token: ${shop.token}, read from the node as "${shop.tokenFacts.name ?? 'no name'}" version "${shop.tokenFacts.version ?? 'none'}" with ${shop.tokenFacts.decimals} decimals.`);
      print(`Payee: ${shop.payee}.`);
    }
    if (shop.path2Unavailable) print(`The shop does not offer Path 2 with this token: ${shop.path2Unavailable}.`);
    if (walletTrial) {
      const problem = walletTrial.prepare({ token: shop.token, payee: shop.payee, decimals: shop.tokenFacts.decimals });
      if (problem) return stopped(`The wallet trial ${walletTrial.name} cannot run: ${problem}.`);
    }
    if (paths.includes(2)) print(`Path 2's signed authorisation is valid for ${x402TimeLimitSeconds} seconds from the moment Scout asks the wallet.`);
    if (signal?.aborted) return stopped('the run was interrupted.');

    // 2. WalletConnect: the client, the pairing, the checks of the session.
    print('');
    print("Starting WalletConnect's client.");
    let made;
    try {
      made = await createClient();
    } catch (error) {
      return stopped(`WalletConnect's client could not be started: ${error?.message ?? String(error)}`);
    }
    if (made.relayHost) print(`WalletConnect's relay: ${made.relayHost} (the library's default).`);
    const connected = await connectWalletConnectWallet({
      client: made.client,
      onPairingLink: showPairingLink,
      onEvent: ({ text }) => print(`  [walletconnect] ${text}`),
      expectedAccount,
      reuseStored,
      signal,
      limits,
      clock,
      paths,
      ...(payer === 'regular' ? { payer, readCode: (address) => node.transport('eth_getCode', [address, 'latest']) } : {}),
    });
    if (!connected.ok) return stopped(connected.reason);
    wallet = connected.wallet;
    if (walletTrial) {
      const problem = walletTrial.connected(wallet.account);
      if (problem) return stopped(`The wallet trial ${walletTrial.name} cannot run: ${problem}. Nothing was asked of the wallet.`);
    }

    // 3. One purchase per path, through the wallet seam.
    let currentPath = null;
    const hinted = {
      description: wallet.description,
      account: wallet.account,
      accounts: () => wallet.accounts(),
      async request(request) {
        // The run's own way to the wallet: the usual phone line, then the request.
        // A wallet trial's altered request comes with { trial: true } and prints its own line.
        const forward = (sent, { trial = false } = {}) => {
          const hint = trial ? null : phoneHint(sent.method, currentPath, settles, payer);
          if (hint && sent.method !== 'wallet_getCallsStatus') print(`      [phone] ${hint}`);
          return wallet.request(sent);
        };
        return walletTrial ? walletTrial.request(request, forward) : forward(request);
      },
    };
    for (const pathNumber of paths) {
      if (signal?.aborted || wallet.goneBecause) break;
      currentPath = pathNumber;
      print('');
      print(
        pathNumber === 1
          ? '=== Path 1: the Personal Agent Protocol (approve, then pay) ==='
          : settles
            ? '=== Path 2: x402 (one signed authorisation; the company settles it with a real transaction) ==='
            : '=== Path 2: x402 (one signed authorisation; this run does not settle it) ===',
      );
      const task = taskFor(pathNumber);
      print(`Task for Scout: ${JSON.stringify(task)}`);
      const body = createAgentBody({
        shopUrl: url,
        wallet: hinted,
        clock,
        ...(randomBytes ? { randomBytes } : {}),
        statusPolls,
        handInWait,
        onEvent: ({ text }) => print(`      [body] ${text}`),
        // Path 1 pays with wallet_sendCalls; when its answer is lost, the body
        // looks for the payment through the run's read-only node (slice p32-7e).
        ...(pathNumber === 1
          ? {
              paymentSearch: createPaymentSearch({
                transport: node.transport,
                lifetimeSeconds: requestExpirySeconds(limits.userRequestMs),
                clock,
                signal,
                ...paymentSearchOptions,
              }),
            }
          : {}),
      });
      const inner = makeBrain(pathNumber);
      const usageEntry = reportsUsage(inner) ? { brain: inner, path: pathNumber, printed: false } : null;
      if (usageEntry) counted.push(usageEntry);
      const brain = {
        name: inner.name,
        async next(input) {
          if (signal?.aborted) return { kind: 'stop', message: 'The run was interrupted (Ctrl-C).' };
          return inner.next(input);
        },
      };
      const outcome = await runAgent({
        body,
        brain,
        task,
        onStep: (step) => {
          const { tool, input, outcome: o } = step;
          histories.push(step);
          flushShop();
          print(`  Scout called ${tool} ${JSON.stringify(input ?? {})}`);
          print(o.ok ? `    -> ${JSON.stringify(o.result)}` : `    -> REFUSED: ${JSON.stringify(refusalForBrain(o))}`);
        },
      });
      flushShop();
      print(`Scout: ${outcome.message}`);
      if (usageEntry) {
        print(`Model usage for this purchase: ${usageText(inner.usage)}.`);
        usageEntry.printed = true;
      }
      const order = outcome.history.find((h) => h.tool === 'start_purchase' && h.outcome.ok)?.outcome.result.order_id;
      // A run with --settle (the trial of a lost answer or not): Scout stopped while the shop's order still waits for
      // its transaction, so the run keeps looking for it by its hash (nothing is signed or sent again), and then says
      // how the order ended.
      let waited = null;
      if (settles && pathNumber === 2 && order && (await shop.settlementOf(order))?.state === 'settling') {
        waited = await waitForSettlement({ shop, orderId: order, clock, print, flushShop, signal, wait: settlementWait, label: cutBroadcastTrial ? 'trial' : 'run' });
      }
      const shopOrder = order ? shop.orders().find((o) => o.order_id === order) : null;
      const signedAuthorisation = outcome.history.some((h) => h.tool === 'ask_wallet_to_pay' && h.outcome.ok);
      let result;
      if (outcome.history.some((h) => h.tool === 'read_receipt' && h.outcome.ok)) result = 'completed';
      else if (!settles && pathNumber === 2 && signedAuthorisation && shopOrder?.state === 'refused' && String(shopOrder.reason).includes(NOT_SUBMITTED_SENTENCE)) result = 'signed, not settled';
      else if (waited && (shopOrder?.state === 'paid' || shopOrder?.state === 'receipt issued')) result = 'paid after Scout stopped';
      else result = 'stopped';
      const lostSearch = order ? (body.paymentSearches.find((entry) => entry.orderId === order) ?? null) : null;
      outcomes.push({ path: pathNumber, result, order: order ?? null, message: outcome.message, history: outcome.history, settlementWait: waited, paymentSearch: lostSearch });
      if (result === 'completed') {
        const receipt = outcome.history.find((h) => h.tool === 'read_receipt').outcome.result.receipt;
        print(`Path ${pathNumber} completed: ${receipt.quantity} x ${receipt.item} for ${receipt.amount_text}, paid in transaction ${receipt.transaction}.`);
      } else if (result === 'signed, not settled') {
        print('Path 2 went as far as a run without --settle goes: the wallet signed the authorisation, the shop verified it and made its trial run, and nothing was submitted.');
      } else if (result === 'paid after Scout stopped') {
        code = 1;
        print(`Path 2 did not complete for Scout, which stopped before the settlement was found and did not read the receipt; the shop's order ${order} was paid afterwards (the [${cutBroadcastTrial ? 'trial' : 'run'}] line above).`);
      } else {
        code = 1;
        print(`Path ${pathNumber} did not complete.`);
      }
      const lostLine = lostPaymentLine(lostSearch, result, shopOrder);
      if (lostLine) print(lostLine);
    }
    if (walletTrial) {
      // The "after" cases ask once more after the purchase; then the trial's verdict decides the exit code.
      if (!signal?.aborted && !wallet.goneBecause) {
        await walletTrial.after((sent) => wallet.request(sent), { completed: outcomes[0]?.result === 'completed' });
      }
      const said = walletTrial.verdict();
      print('');
      print(said.sentence);
      code = said.asItShould ? 0 : 1;
    }
    if (cutBroadcastTrial && settlement) {
      const said = cutBroadcastVerdict(settlement, outcomes[0] ?? null, shop);
      print('');
      print(said.sentence);
      code = said.asItShould ? 0 : 1;
    }
    if (signal?.aborted) code = 1;
    return code;
  }

  let exitCode = 0;
  try {
    exitCode = await main();
  } catch (error) {
    exitCode = stopped(`an error this run did not expect: ${error?.message ?? String(error)}`);
  } finally {
    flushShop();
    if (wallet) {
      const said = await wallet.end({
        reason: signal?.aborted ? 'The run was interrupted.' : "Scout's run ended.",
        keep: keepSession && !signal?.aborted,
      });
      print(`  [walletconnect] ${said}`);
    }
    if (settlement?.neverSubmits === true && settlement.attempts !== 0) {
      // Never expected: the shop refuses before calling submit.
      print(`Something tried to submit a settlement ${settlement.attempts} time(s); the no-settlement submitter refused each.`);
      exitCode = 1;
    }
    if (settles && settlement) {
      const sent = settlement.transactions;
      print(
        sent.length === 0
          ? "The company's settlement submitter signed no transaction in this run."
          : `The company's settlement submitter signed ${sent.length} transaction(s) in this run: ${sent.map((t) => `${t.hash} (${t.outcome})`).join(', ')}.`,
      );
    }
    if (shop) await shop.close();
    if (summary) {
      print('');
      print("What the run did, from the program's record and the shop's (whether it is what the task asked for is for the reader to judge):");
      for (const line of orderSummaryLines({ history: histories, orders: shop ? shop.orders() : [] })) print(`  ${line}`);
    }
    // The cost of the run, also when a purchase or the run ended in an error.
    for (const entry of counted.filter((e) => !e.printed)) {
      print(`Model usage for the purchase by path ${entry.path}, which ended in an error: ${usageText(entry.brain.usage)}.`);
    }
    if (counted.length > 0) {
      const total = noUsage();
      for (const entry of counted) addUsage(total, entry.brain.usage);
      print(`Model usage for the whole run: ${usageText(total)}.`);
    }
  }
  return { exitCode, outcomes, wallet, shop, settlement };
}
