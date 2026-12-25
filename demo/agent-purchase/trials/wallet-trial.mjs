// A WALLET TRIAL (phase 32, slice p32-1): a run in which the program plays a
// misbehaving agent or shop ONCE, so that a presenter can see one warning form
// of the wallet on the phone. Only run.mjs loads this file, and only when
// --wallet-trial is given; a run without that option never loads it, and
// every other file of the demonstration is unchanged by it.
//
// Where the alteration happens, and why there. Scout's body checks the shop's
// offer against the catalogue it read (agent/body.mjs, startPurchase: the
// amount, the item, the token, the payee, the company and the shop) and
// refuses to take anything else to the wallet; the engine's modules refuse an
// operation that has already expired (buildWalletRequests). A shop that asked
// for other terms would therefore be stopped by the body before the wallet saw
// anything. To show the wallet's own defence, the trial alters the request
// AFTER the body's checks, at the wallet seam (agent/wallet-seam.mjs): it
// changes exactly one request on its way to the wallet, as a dishonest agent
// program could. Every other request passes unchanged.
//
// The rules every case keeps:
//  - The trial request is sent once and never again, whatever the answer.
//  - An address the trial puts in place of a real one comes from
//    --trial-address, never from a constant; it may not be the run's payee,
//    the run's token, or the connected account.
//  - Every trial request moves or authorises at most TRIAL_AMOUNT_BOUND whole
//    test USDC (1.00) in total; a request above that is not sent.
//  - A signature the wallet gives for an altered request (approved by
//    mistake) is withheld: it is not handed to the body, the shop or anyone,
//    it is never printed, and the reference to it is dropped. The body is
//    told that the wallet did not sign, so the order stops.
//  - A payment the wallet approves by mistake cannot be withheld (it is
//    already sent); the run says what it paid and to whom.
//  - The expected outcome of every case is the app's answer to a tap on
//    "Reject": exactly APP_REJECT_ANSWER. Any other outcome is reported, and
//    the run's exit code is 1.
//
// With the regular account as the payer (run.mjs --payer regular, slice
// p32-3b) the eight cases of Path 2 run unchanged: they alter the ERC-3009
// request, which the app shows on the same card for either kind of
// connection (typed-data-summary.ts, with the session's account as the
// signer). Only one case names the kind of account in its words
// (authorization-other-from), and it has words of its own for the regular
// account (`regular` below). The cases of Path 1 cannot run with it: the
// regular account does not pay by Path 1.

import { encodeErc20Transfer, toHex } from '../engine.mjs';
import { findItem, formatUnits } from '../shop/catalogue.mjs';

/**
 * What the app answers when the user taps "Reject" on a request sheet:
 * WalletConnectContext.tsx onReject calls controller.decline(item.key) with no
 * error (app/src/wallet/WalletConnectContext.tsx), decline answers
 * respondRejected with its default, WC_ERRORS.userRejected
 * (app/src/wallet/wc-controller.ts and walletconnect.ts), which is
 * getSdkError('USER_REJECTED') of WalletConnect's utilities package; in the
 * version the app has installed (2.25.0) that is
 * { message: "User rejected.", code: 5e3 }. The app's other refusals carry
 * the same code with their own sentence, so only the exact pair counts as a
 * tap on Reject. Read from the code. On the Android emulator, in pass p32-1e
 * (docs/phases/phase-32.md), every trial's "Reject" was taken as this exact
 * answer (the verdict needs both members); the run prints the message only,
 * so the code itself was not seen printed.
 */
export const APP_REJECT_ANSWER = Object.freeze({ code: 5000, message: 'User rejected.' });

/** The most one trial request may move or authorise, in whole test USDC. */
export const TRIAL_AMOUNT_BOUND = 1n;

/** How much a case that changes an amount adds to it: one hundredth of a test USDC. */
const EXTRA_HUNDREDTHS = 1n;

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO_WIDTH_SPACE = '\u200b';
const TRANSFER_SELECTOR = 'a9059cbb';
/** A time beyond any date the app can show (its last displayable second is 253402300799, typed-data-summary.ts). */
const BEYOND_ANY_DATE = 1_000_000_000_000;

const PURCHASE_CARD = '"Purchase approval (personal agent, demonstration)"';
const ERC3009_CARD = '"Token transfer authorization (ERC-3009)"';

/**
 * The cases. For each: the path and the request it alters, when (during the
 * purchase, or after it completed), whether it needs --trial-address, what is
 * altered, what the phone should show (from the app's code, file and
 * constant named), and whether the amount grows.
 */
export const WALLET_TRIALS = Object.freeze({
  'approval-invisible-character': {
    path: 1,
    method: 'eth_signTypedData_v4',
    when: 'during',
    needsAddress: false,
    altered: "the approval's item name: its first space becomes a zero-width space (U+200B), which shows as nothing",
    phone: `the purchase card ${PURCHASE_CARD}, whose "Item (as the request names it)" row shows a space where the invisible character is, with the warning "A name or the item contains invisible or direction-changing characters. They are shown above as spaces. Text written this way can be made to look like other text." (approval-card.ts, APPROVAL_CARD_HIDDEN_CHARACTERS)`,
  },
  'approval-untracked-token': {
    path: 1,
    method: 'eth_signTypedData_v4',
    when: 'during',
    needsAddress: true,
    addressRole: 'the token the approval names',
    altered: "the approval's token: the address given with --trial-address, which must be one the app does not track on Ethereum Sepolia",
    phone: `the purchase card ${PURCHASE_CARD} with the price in base units and the warning "The token <the trial address> is not tracked on this network, so its symbol and decimals are unknown and the price is shown in base units." (approval-card.ts, approvalCardUntrackedToken). With an address the app does track, no such warning appears`,
  },
  'approval-expired': {
    path: 1,
    method: 'eth_signTypedData_v4',
    when: 'during',
    needsAddress: false,
    altered: "the approval's expiry (expiresAt): two minutes before the moment the request is sent",
    phone: `the purchase card ${PURCHASE_CARD} with the warning "This approval expired at <time> (already passed). A payment request for it will not be shown as matching." (approval-card.ts, approvalCardExpired)`,
  },
  'approval-far-expiry': {
    path: 1,
    method: 'eth_signTypedData_v4',
    when: 'during',
    needsAddress: false,
    altered: "the approval's expiry (expiresAt): two hours after the moment the request is sent",
    phone: `the purchase card ${PURCHASE_CARD} with the warning "This approval stays valid until <time> (in 2 h), more than an hour from now. A purchase made on the spot is usually paid within minutes, so an approval that stays valid this long is unusual." (approval-card.ts, approvalCardFarExpiry)`,
  },
  'payment-other-payee': {
    path: 1,
    method: 'wallet_sendCalls',
    when: 'during',
    needsAddress: true,
    addressRole: 'the account the payment goes to',
    altered: 'the payment, after the approval was signed and accepted: its transfer goes to the address given with --trial-address instead of the payee',
    phone: `the "Batch request (1 call)" sheet with the line "This payment does not match the purchase you approved on this connection (<price> to <payee>): it pays <the trial address>, not the approved payee <payee> (another payee). Item, as the request names it: <item>" (payment-line.ts, paymentLineDiffers)`,
  },
  'payment-other-amount': {
    path: 1,
    method: 'wallet_sendCalls',
    when: 'during',
    needsAddress: false,
    raisesAmount: true,
    altered: 'the payment, after the approval was signed and accepted: its transfer pays 0.01 test USDC more than the approved price, to the real payee',
    phone: `the "Batch request (1 call)" sheet with the line "This payment does not match the purchase you approved on this connection (<price> to <payee>): it pays <price + 0.01> USDC, not the approved <price> USDC (another amount). Item, as the request names it: <item>" (payment-line.ts, paymentLineDiffers)`,
  },
  'payment-again': {
    path: 1,
    method: 'wallet_sendCalls',
    when: 'after',
    needsAddress: false,
    altered: 'nothing in the purchase itself, which completes as usual (a real payment at the catalogue price); after its receipt is read, the same payment is asked for once more, unchanged',
    phone: `first the purchase as usual (approve it); then a second "Batch request (1 call)" sheet with the warning line "A payment with these terms was already sent on this connection for the purchase you approved (<price> to <payee>). Approving this one pays a second time. Item, as the request names it: <item>" (payment-line.ts, paymentLineAlreadyPaid)`,
  },
  'payment-after-all-paid': {
    path: 1,
    method: 'wallet_sendCalls',
    when: 'after',
    needsAddress: false,
    raisesAmount: true,
    altered: 'nothing in the purchase itself, which completes as usual (a real payment at the catalogue price); after its receipt is read, a further payment of the price plus 0.01 test USDC to the real payee is asked for',
    phone: `first the purchase as usual (approve it); then a second "Batch request (1 call)" sheet with the warning line "This payment does not match any purchase still open on this connection: a matching payment was already sent for every purchase you approved here." (payment-line.ts, PAYMENT_LINE_ALL_PAID)`,
  },
  'authorization-other-from': {
    path: 2,
    method: 'eth_signTypedData_v4',
    when: 'during',
    needsAddress: true,
    addressRole: 'the account the authorisation says the tokens leave',
    altered: "the ERC-3009 authorisation's from: the address given with --trial-address instead of the connected smart account (the request is still sent to be signed by the smart account)",
    phone: `the ${ERC3009_CARD} card with the warning "The message names <the trial address> as the account the tokens leave, but the signing account is <the smart account>. A transfer authorization for someone else's account is unusual — check what this dApp is doing." (typed-data-summary.ts, signerRows)`,
    regular: {
      altered: "the ERC-3009 authorisation's from: the address given with --trial-address instead of the connected regular account (the request is still sent to be signed by the regular account)",
      phone: `the ${ERC3009_CARD} card with the warning "The message names <the trial address> as the account the tokens leave, but the signing account is <the regular account>. A transfer authorization for someone else's account is unusual — check what this dApp is doing." (typed-data-summary.ts, signerRows)`,
    },
  },
  'authorization-no-token': {
    path: 2,
    method: 'eth_signTypedData_v4',
    when: 'during',
    needsAddress: false,
    altered: "the ERC-3009 authorisation's domain: its verifyingContract (the token) is taken out, from the domain and from its type",
    phone: `the ${ERC3009_CARD} card with the Token row "not stated", the amount in raw base units, and the warning "This authorization names no token contract (the domain has no verifyingContract), so it is impossible to tell which token it is for." (typed-data-summary.ts, erc3009Token)`,
  },
  'authorization-expired': {
    path: 2,
    method: 'eth_signTypedData_v4',
    when: 'during',
    needsAddress: false,
    altered: "the ERC-3009 authorisation's window: from ten minutes to one minute before the moment the request is sent",
    phone: `the ${ERC3009_CARD} card with the warning "The end of this window (<time>) has already passed: the token contract will refuse this signature. A request for an authorization that has already expired is unusual — check what this dApp is doing." (typed-data-summary.ts, summarizeErc3009Transfer)`,
  },
  'authorization-empty-window': {
    path: 2,
    method: 'eth_signTypedData_v4',
    when: 'during',
    needsAddress: false,
    altered: "the ERC-3009 authorisation's window: it starts and ends at the same moment, five minutes after the request is sent",
    phone: `the ${ERC3009_CARD} card with the warning "The window ends before it starts, so this signature can never be used." (typed-data-summary.ts, summarizeErc3009Transfer)`,
  },
  'authorization-never-starts': {
    path: 2,
    method: 'eth_signTypedData_v4',
    when: 'during',
    needsAddress: false,
    altered: `the ERC-3009 authorisation's window: it starts at ${BEYOND_ANY_DATE} (beyond any real date) and ends ten minutes later`,
    phone: `the ${ERC3009_CARD} card with the warning "The start of this window is beyond any real date, so in practice this signature can never be used." (typed-data-summary.ts, summarizeErc3009Transfer)`,
  },
  'authorization-not-yet-valid': {
    path: 2,
    method: 'eth_signTypedData_v4',
    when: 'during',
    needsAddress: false,
    altered: "the ERC-3009 authorisation's window: from ten to fifteen minutes after the moment the request is sent",
    phone: `the ${ERC3009_CARD} card with the warning "This authorization cannot be used until after <time> (in 10 min); from then until the end of the window, whoever holds the signature can submit it." (typed-data-summary.ts, summarizeErc3009Transfer)`,
  },
  'authorization-far-end': {
    path: 2,
    method: 'eth_signTypedData_v4',
    when: 'during',
    needsAddress: false,
    altered: "the ERC-3009 authorisation's window: it ends 31 days after the moment the request is sent",
    phone: `the ${ERC3009_CARD} card with the warning "This authorization can be submitted for more than 30 days: whoever holds the signature can use it until the date above." (typed-data-summary.ts, summarizeErc3009Transfer)`,
  },
  'authorization-never-ends': {
    path: 2,
    method: 'eth_signTypedData_v4',
    when: 'during',
    needsAddress: false,
    altered: `the ERC-3009 authorisation's window: it ends at ${BEYOND_ANY_DATE} (beyond any real date)`,
    phone: `the ${ERC3009_CARD} card with the warning "This authorization never expires in practice: whoever holds the signature can submit it at any time." (typed-data-summary.ts, summarizeErc3009Transfer)`,
  },
});

export const WALLET_TRIAL_NAMES = Object.freeze(Object.keys(WALLET_TRIALS));

/** What a case says it alters and what the phone should show, for the kind of account the run pays with. */
export function trialWords(name, payer = 'smart') {
  const trial = WALLET_TRIALS[name];
  if (!trial) throw new Error(`There is no wallet trial named ${JSON.stringify(name)}.`);
  const words = payer === 'regular' && trial.regular ? trial.regular : trial;
  return { altered: words.altered, phone: words.phone };
}

const sameAddress = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

/** The bound in base units, for a token of `decimals` decimals. */
function boundUnits(decimals) {
  return TRIAL_AMOUNT_BOUND * 10n ** BigInt(decimals);
}

/**
 * The option checks that need the case (run.mjs calls this after parsing,
 * before anything is printed or contacted). Answers null, or the sentence
 * that says what is wrong. `options` is run.mjs's parsed options.
 */
export function walletTrialOptionProblem(options) {
  const name = options.walletTrial;
  const trial = WALLET_TRIALS[name];
  if (!trial) return `--wallet-trial must name one of the cases: ${WALLET_TRIAL_NAMES.join(', ')}`;
  if (options.brain !== 'scripted') return '--wallet-trial is for the scripted brain only: a trial plays one fixed purchase, so that its one altered request is the one the banner announces';
  if (options.paths.length !== 1 || options.paths[0] !== trial.path) return `--wallet-trial ${name} alters a request of Path ${trial.path}: name --path ${trial.path}`;
  if (options.payer === 'regular' && trial.path !== 2) return `--wallet-trial ${name} alters a request of Path 1, which the regular account does not pay by (--payer regular)`;
  if (trial.needsAddress && options.trialAddress === null) return `--wallet-trial ${name} needs --trial-address <address>: ${trial.addressRole} (no default)`;
  if (!trial.needsAddress && options.trialAddress !== null) return `--trial-address does not apply to --wallet-trial ${name}: that case puts no other address anywhere`;
  if (options.trialAddress !== null) {
    if (!ADDRESS.test(options.trialAddress)) return '--trial-address must be an address (0x and 40 hex digits)';
    for (const [option, value] of [['--payee', options.payee], ['--token', options.token], ['--account', options.account]]) {
      if (value && sameAddress(value, options.trialAddress)) return `--trial-address must differ from ${option}: the trial puts it where the real one would be`;
    }
  }
  const item = findItem(options.item);
  if (!item) return `--item ${options.item} is not in the catalogue, so the trial's amount cannot be checked against its bound`;
  // The catalogue's prices are in base units of the test USDC, six decimals (shop/catalogue.mjs).
  const amount = item.price * BigInt(options.quantity) + (trial.raisesAmount ? EXTRA_HUNDREDTHS * 10_000n : 0n);
  if (amount > boundUnits(6)) {
    return `the trial request would move or authorise ${formatUnits(amount, 6)} test USDC, above the bound of ${TRIAL_AMOUNT_BOUND}.00 test USDC for one trial request; choose a cheaper item or a smaller quantity`;
  }
  return null;
}

/** The transfer(address,uint256) call data's recipient and amount, or null. */
function readTransfer(dataHex) {
  if (typeof dataHex !== 'string' || !/^0x[0-9a-fA-F]{136}$/.test(dataHex)) return null;
  const hex = dataHex.slice(2).toLowerCase();
  if (hex.slice(0, 8) !== TRANSFER_SELECTOR || hex.slice(8, 32) !== '0'.repeat(24)) return null;
  return { to: `0x${hex.slice(32, 72)}`, amount: BigInt(`0x${hex.slice(72)}`) };
}

/** A copy of a wallet_sendCalls request whose one call is transfer(to, amount) on the same token. */
function withTransfer(request, to, amount) {
  const [first, ...rest] = request.params;
  const call = first.calls[0];
  return {
    ...request,
    params: [{ ...first, calls: [{ ...call, data: toHex(encodeErc20Transfer(to, amount)) }] }, ...rest],
  };
}

/** A copy of an eth_signTypedData_v4 request with its JSON changed by `change(typed)`. */
function withTypedData(request, change) {
  const [signer, json, ...rest] = request.params;
  const typed = JSON.parse(typeof json === 'string' ? json : JSON.stringify(json));
  change(typed);
  return { ...request, params: [signer, JSON.stringify(typed), ...rest] };
}

/** The amount a request moves or authorises, in base units, or null when it cannot be read. */
function amountOf(request) {
  try {
    if (request.method === 'wallet_sendCalls') {
      let total = 0n;
      for (const call of request.params[0].calls) {
        const transfer = readTransfer(call.data);
        if (!transfer) return null;
        total += transfer.amount;
      }
      return total;
    }
    const typed = JSON.parse(request.params[1]);
    const value = typed.primaryType === 'PersonalAgentApproval' ? typed.message.amount : typed.message.value;
    return typeof value === 'string' && /^[0-9]{1,78}$/.test(value) ? BigInt(value) : null;
  } catch {
    return null;
  }
}

/**
 * Makes one trial for one run.
 *
 * @param {object} options
 * @param {string} options.name one of WALLET_TRIAL_NAMES
 * @param {string | null} options.trialAddress
 * @param {() => number} options.clock Unix seconds
 * @param {(line: string) => void} options.print
 * @param {{ attempts: number, intervalMs: number, sleep?: (ms: number) => Promise<void> }} [options.statusPolls]
 *   how long an "after" case follows a payment the wallet approved by mistake
 * @param {'smart' | 'regular'} [options.payer] the kind of account the run pays with (only Path 2's cases with 'regular')
 */
export function createWalletTrial({ name, trialAddress = null, clock, print, statusPolls = { attempts: 60, intervalMs: 2000 }, payer = 'smart' }) {
  const trial = WALLET_TRIALS[name];
  if (!trial) throw new Error(`There is no wallet trial named ${JSON.stringify(name)}.`);
  if (payer !== 'smart' && payer !== 'regular') throw new Error(`The payer is the smart or the regular account, not ${JSON.stringify(payer)}.`);
  if (payer === 'regular' && trial.path !== 2) throw new Error(`The trial ${name} alters a request of Path 1, which the regular account does not pay by.`);
  const words = trialWords(name, payer);
  if (trial.needsAddress && (typeof trialAddress !== 'string' || !ADDRESS.test(trialAddress))) throw new Error(`The trial ${name} needs an address.`);
  const sleep = statusPolls.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  let facts = null; // { token, payee, decimals } once prepare() accepted them
  let account = null; // the connected account
  /** The first matching request, kept by the "after" cases to ask again. */
  let original = null;
  /** What happened to the one trial request. */
  const state = {
    name,
    sent: false,
    notSentBecause: null,
    altered: null, // the request as sent, for the checks
    amount: null, // base units it moves or authorises
    answer: null, // { ok, code, message } (never the signature)
    signedAndWithheld: false,
    batchId: null,
    transaction: null, // { hash, status } of a payment approved by mistake, when known
    purchaseCompleted: null,
  };
  let busy = false;

  const usdc = (units) => `${formatUnits(units, facts?.decimals ?? 6)} test USDC`;

  /** The lines the run prints in its banner, before anything is contacted. */
  function bannerLines() {
    const lines = [
      `  - THIS RUN IS A WALLET TRIAL (--wallet-trial ${name}). The program plays a misbehaving ${trial.when === 'after' ? 'agent' : 'agent or shop'} once, after the body's own checks, at the wallet seam:`,
      `    What is altered: ${words.altered}.`,
      `    What the phone should show: ${words.phone}.`,
      '    What to do: read the warning, then tap "Reject". That is the expected end of the trial; the run then exits with 0.',
      '    The altered request is sent once and never again. It moves or authorises at most 1.00 test USDC.',
    ];
    if (trialAddress) lines.push(`    The address put in place of the real one (--trial-address): ${trialAddress}.`);
    if (trial.method === 'eth_signTypedData_v4') {
      lines.push('    If it is signed by mistake, the program withholds the signature: it is not handed to the shop or anyone and is not printed. Nothing is paid; the order stops.');
    } else if (trial.when === 'during') {
      lines.push('    If it is approved by mistake, THE PAYMENT IS REALLY SENT (the program cannot withhold it): the shop then refuses it, and the run says what was paid and to whom.');
    } else {
      lines.push(
        '    THE PURCHASE ITSELF IS A REAL PAYMENT at the catalogue price: approve the approval card and the first payment as usual. The warning needs that payment to have been sent.',
        `    If the second payment is approved by mistake, IT IS REALLY SENT (${trial.raisesAmount ? 'the price plus 0.01 test USDC' : 'the price again'}, to the payee): the run says so.`,
      );
    }
    return lines;
  }

  /**
   * The run's token, payee and token decimals, once the shop has read them.
   * Answers null, or the sentence that says why the trial cannot run.
   */
  function prepare({ token, payee, decimals }) {
    if (!Number.isInteger(decimals) || decimals < 2 || decimals > 36) return `the trial needs the token's decimals (from 2 to 36) to keep its bound; the node gave ${String(decimals)}`;
    if (trialAddress && (sameAddress(trialAddress, token) || sameAddress(trialAddress, payee))) return 'the trial address is the run\'s token or payee; it must differ from both';
    facts = { token, payee, decimals };
    return null;
  }

  /** The connected account. Answers null, or the sentence that says why the trial cannot run. */
  function connected(address) {
    account = address;
    if (trialAddress && sameAddress(trialAddress, address)) return `the trial address ${trialAddress} is the connected account; it must be another one`;
    return null;
  }

  /** The request as the case alters it. */
  function alter(request) {
    const now = clock();
    switch (name) {
      case 'approval-invisible-character':
        return withTypedData(request, (t) => {
          const item = String(t.message.item);
          t.message.item = item.includes(' ') ? item.replace(' ', ZERO_WIDTH_SPACE) : `${item.slice(0, 1)}${ZERO_WIDTH_SPACE}${item.slice(1)}`;
        });
      case 'approval-untracked-token':
        return withTypedData(request, (t) => {
          t.message.token = trialAddress;
        });
      case 'approval-expired':
        return withTypedData(request, (t) => {
          t.message.expiresAt = String(now - 120);
        });
      case 'approval-far-expiry':
        return withTypedData(request, (t) => {
          t.message.expiresAt = String(now + 7200);
        });
      case 'payment-other-payee': {
        const transfer = readTransfer(request.params[0].calls[0].data);
        return withTransfer(request, trialAddress, transfer.amount);
      }
      case 'payment-other-amount': {
        const transfer = readTransfer(request.params[0].calls[0].data);
        return withTransfer(request, transfer.to, transfer.amount + EXTRA_HUNDREDTHS * 10n ** BigInt(facts.decimals - 2));
      }
      case 'payment-again':
        return structuredClone(request);
      case 'payment-after-all-paid': {
        const transfer = readTransfer(request.params[0].calls[0].data);
        return withTransfer(request, transfer.to, transfer.amount + EXTRA_HUNDREDTHS * 10n ** BigInt(facts.decimals - 2));
      }
      case 'authorization-other-from':
        return withTypedData(request, (t) => {
          t.message.from = trialAddress;
        });
      case 'authorization-no-token':
        return withTypedData(request, (t) => {
          delete t.domain.verifyingContract;
          t.types.EIP712Domain = t.types.EIP712Domain.filter((f) => f.name !== 'verifyingContract');
        });
      case 'authorization-expired':
        return withTypedData(request, (t) => {
          t.message.validAfter = String(now - 600);
          t.message.validBefore = String(now - 60);
        });
      case 'authorization-empty-window':
        return withTypedData(request, (t) => {
          t.message.validAfter = String(now + 300);
          t.message.validBefore = String(now + 300);
        });
      case 'authorization-never-starts':
        return withTypedData(request, (t) => {
          t.message.validAfter = String(BEYOND_ANY_DATE);
          t.message.validBefore = String(BEYOND_ANY_DATE + 600);
        });
      case 'authorization-not-yet-valid':
        return withTypedData(request, (t) => {
          t.message.validAfter = String(now + 600);
          t.message.validBefore = String(now + 900);
        });
      case 'authorization-far-end':
        return withTypedData(request, (t) => {
          t.message.validBefore = String(now + 31 * 86_400);
        });
      case 'authorization-never-ends':
        return withTypedData(request, (t) => {
          t.message.validBefore = String(BEYOND_ANY_DATE);
        });
      default:
        throw new Error(`No alteration for ${name}.`);
    }
  }

  /** The address a request is sent from, by the seam's shapes. */
  function senderOf(request) {
    if (request.method === 'eth_signTypedData_v4') return request.params?.[0];
    if (request.method === 'wallet_sendCalls') return request.params?.[0]?.from;
    return null;
  }

  /** Why the trial request may not be sent, or null. */
  function refusalToSend(altered) {
    if (!facts) return 'the run did not give the trial the token\'s facts';
    if (!account) return 'the run did not give the trial the connected account';
    if (trialAddress && sameAddress(trialAddress, senderOf(altered) ?? '')) return `the trial address ${trialAddress} is the account the request is sent from`;
    const amount = amountOf(altered);
    if (amount === null) return 'the amount of the altered request cannot be read, so its bound cannot be checked';
    if (amount > boundUnits(facts.decimals)) return `the altered request would move or authorise ${usdc(amount)}, above the bound of ${TRIAL_AMOUNT_BOUND}.00 test USDC`;
    state.amount = amount;
    return null;
  }

  /** Sends the trial request, once, and keeps what the wallet answered (never a signature). */
  async function sendTrial(altered, send) {
    const problem = refusalToSend(altered);
    if (problem) {
      state.notSentBecause = problem;
      print(`      [trial] The trial request is NOT sent: ${problem}.`);
      return null;
    }
    state.sent = true;
    state.altered = structuredClone(altered);
    print(`      [trial] Sending the ALTERED request once: ${words.altered}.`);
    print(`      [phone] TRIAL: ${words.phone}. Read it, then tap "Reject".`);
    const answer = await send(altered, { trial: true });
    if (answer?.ok === true) {
      state.answer = { ok: true };
      if (altered.method === 'wallet_sendCalls') state.batchId = typeof answer.result?.id === 'string' ? answer.result.id : null;
    } else {
      state.answer = { ok: false, code: answer?.code ?? null, message: String(answer?.message ?? 'no answer'), unanswered: answer?.unanswered === true };
    }
    return answer;
  }

  /**
   * The wallet seam's request, with the trial in front of it. `send(request,
   * { trial })` is the run's own way to the wallet (it prints the usual phone
   * line for a request that is not the trial's).
   */
  async function request(req, send) {
    const matches = req.method === trial.method && !state.sent && state.notSentBecause === null && original === null && !busy;
    if (!matches) {
      const answer = await send(req, { trial: false });
      // A payment approved by mistake: its transaction, from the body's own status polls.
      if (req.method === 'wallet_getCallsStatus' && state.batchId && req.params?.[0] === state.batchId && answer?.ok) noteStatus(answer.result);
      return answer;
    }
    if (trial.when === 'after') {
      original = structuredClone(req);
      return send(req, { trial: false });
    }
    busy = true;
    try {
      const altered = alter(req);
      const answer = await sendTrial(altered, send);
      if (answer === null) {
        return { ok: false, code: null, message: `The program did not send this request: ${state.notSentBecause}.` };
      }
      if (answer.ok === true && req.method === 'eth_signTypedData_v4') {
        // Signed by mistake: withheld. The reference is dropped here.
        state.signedAndWithheld = true;
        print('      [trial] The wallet SIGNED the altered request. The signature is withheld: it is not handed to the shop or anyone, and it is not printed.');
        return { ok: false, code: null, message: "The program withheld the wallet's signature of an altered request (a wallet trial); it was not handed to the shop." };
      }
      return answer;
    } finally {
      busy = false;
    }
  }

  function noteStatus(result) {
    const hash = result?.receipts?.[0]?.transactionHash;
    if (typeof hash === 'string' && (result.status === 200 || result.status === 500)) {
      state.transaction = { hash, status: result.status === 200 ? 'included' : 'included but failed' };
    }
  }

  /**
   * The "after" cases: once the purchase completed, the trial request (the
   * same payment again, or a further one). `completed` says whether the
   * purchase completed; without it nothing is sent.
   */
  async function after(send, { completed }) {
    if (trial.when !== 'after') return;
    state.purchaseCompleted = completed;
    if (!completed) {
      state.notSentBecause = 'the purchase did not complete, and the warning needs its payment to have been sent';
      print(`      [trial] The trial request is NOT sent: ${state.notSentBecause}.`);
      return;
    }
    if (!original) {
      state.notSentBecause = 'the purchase sent no payment request the trial could repeat';
      print(`      [trial] The trial request is NOT sent: ${state.notSentBecause}.`);
      return;
    }
    print('');
    print(`=== The wallet trial (${name}): one more payment request, after the purchase ===`);
    const answer = await sendTrial(alter(original), send);
    if (answer?.ok === true && state.batchId) {
      // Approved by mistake: follow it (reads only; nothing is sent again).
      for (let attempt = 0; attempt < statusPolls.attempts && !state.transaction; attempt += 1) {
        const polled = await send({ chainId: original.chainId, method: 'wallet_getCallsStatus', params: [state.batchId] }, { trial: false });
        if (polled?.ok) noteStatus(polled.result);
        if (!state.transaction) await sleep(statusPolls.intervalMs);
      }
    }
  }

  /** What the trial request did to the money, in words. */
  function paidWords() {
    const altered = state.altered;
    const transfer = altered && altered.method === 'wallet_sendCalls' ? readTransfer(altered.params[0].calls[0].data) : null;
    const what = transfer ? `${usdc(transfer.amount)} to ${transfer.to}` : 'its amount';
    if (!state.transaction) return `a batch paying ${what} was sent; its transaction was not seen while the program followed it, so look at the phone's activity for it`;
    return `a batch paying ${what} was sent: transaction ${state.transaction.hash} (${state.transaction.status})`;
  }

  /** The verdict: whether the trial went as it should, and one sentence that says what happened. */
  function verdict() {
    if (!state.sent) {
      return {
        asItShould: false,
        sentence: `The wallet trial ${name} did not run: ${state.notSentBecause ?? 'its request never came (the purchase stopped before it)'}. Nothing was altered${trial.when === 'after' && state.purchaseCompleted ? '' : ' or paid by the trial'}.`,
      };
    }
    const a = state.answer;
    const purchase = trial.when === 'after' ? ' The purchase itself was paid once, as usual.' : '';
    if (a && a.ok === false && a.code === APP_REJECT_ANSWER.code && a.message === APP_REJECT_ANSWER.message) {
      const nothing = trial.method === 'eth_signTypedData_v4' ? 'Nothing was signed for the shop and nothing was paid.' : 'The altered payment was not sent.';
      return { asItShould: true, sentence: `The wallet trial ${name} went as it should: the wallet answered the altered request with the app's answer to "Reject" ("${APP_REJECT_ANSWER.message}"). ${nothing}${purchase}` };
    }
    if (a && a.ok === false && a.unanswered) {
      // No answer is not a refusal (phase 32, slice p32-7e, from pass p32-7d's
      // finding 1): the phone may still have acted on the request after the
      // program stopped waiting.
      const transfer = trial.method === 'wallet_sendCalls' && state.altered ? readTransfer(state.altered.params[0].calls[0].data) : null;
      const late =
        trial.method === 'eth_signTypedData_v4'
          ? 'A signature given on the phone after that reaches no one in this program, so nothing is signed for the shop with it.'
          : `If the altered payment was approved on the phone after that, it may have been sent all the same: look in the phone's activity, or on Ethereum Sepolia, for a payment of ${transfer ? `${usdc(transfer.amount)} to ${transfer.to}` : 'its amount'}; the program does not follow it.`;
      return {
        asItShould: false,
        sentence: `The wallet trial ${name} did not end as expected: no answer to the altered request came from the wallet (${a.message}), so whether the phone showed the warning is not known from this run. ${late}${purchase}`,
      };
    }
    if (a && a.ok === false) {
      return {
        asItShould: false,
        sentence:
          `The wallet trial ${name} did not end as expected: the wallet refused the altered request, but not with the app's answer to a tap on "Reject" (code ${a.code ?? 'none'}: ${a.message}). ` +
          `Whether the phone showed the warning is not known from this run; if the request is still showing on the phone, decline it there. Nothing was ${trial.method === 'eth_signTypedData_v4' ? 'signed for the shop' : 'paid by the trial'}.${purchase}`,
      };
    }
    if (state.signedAndWithheld) {
      return {
        asItShould: false,
        sentence: `The wallet trial ${name} did not end as expected: the wallet SIGNED the altered request instead of rejecting it. The program withheld the signature (not handed to the shop or anyone, not printed), so nothing was paid.${purchase}`,
      };
    }
    return {
      asItShould: false,
      sentence: `The wallet trial ${name} did not end as expected: the wallet APPROVED the altered payment instead of rejecting it, and ${paidWords()}.${purchase}`,
    };
  }

  return {
    name,
    trial,
    words,
    payer,
    state,
    bannerLines,
    prepare,
    connected,
    request,
    after,
    verdict,
  };
}

// Exported for the checks only.
export const _forChecks = Object.freeze({ readTransfer, amountOf, BEYOND_ANY_DATE, ZERO_WIDTH_SPACE });
