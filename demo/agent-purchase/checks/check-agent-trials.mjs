// Checks of the wallet trials (phase 32, slice p32-1, trials/wallet-trial.mjs)
// and of a user's "Reject" in the middle of a purchase, entirely offline.
//
// Nothing here reaches a network or loads WalletConnect's library: every run
// goes through Scout's real WalletConnect seam (runWithWalletConnect) to the
// stand-in WalletConnect client and the stand-in wallet. Between the two sits
// a stand-in PRESENTER that sees each request exactly as the app would show
// it: the app's own request parser (parseWcRequest), the app's own typed-data
// review (summarizeTypedData, with the demonstration's purchase card
// registered as the app registers it) and the app's own payment line
// (annotateSendCalls, with the demonstration's memory registered and told of
// every approval and payment as the app tells it). The presenter taps
// "Reject" (the app's exact answer to that tap) when the app would show a
// warning beyond the ones every honest request carries, and approves
// otherwise. So a trial that ends "as it should" here proves, from the app's
// own code, that the altered request is the one that carries the warning the
// banner announces, and that no honest request of the run carries one. It
// proves nothing about the phone's screen itself. The screen was seen in
// pass p32-1e (docs/phases/phase-32.md), on the Android emulator, not by
// these checks.
//
// What it proves:
//  - Every case: the warning the app would show for the altered request, the
//    request sent once, the run's last sentence and its exit code 0.
//  - A presenter who approves by mistake: a signature is withheld (not
//    printed, never reaching the shop), a payment is reported with what it
//    paid and to whom, and the exit code is 1. Another refusal, a request
//    that is never answered, and an "after" case whose purchase did not
//    complete each end with their own sentence and exit code 1.
//  - The bounds: the amount bound and the address rules, in the trial's own
//    code and through run.mjs; a trial request above the bound is not sent.
//  - A run without the option: unchanged, and the trial's file is not loaded.
//  - Item 2's first path: what Scout, the body and the shop say when the user
//    taps "Reject" on the approval, the payment or the authorisation.
//
// Run from the repository root after `npm run build`:
//   node demo/agent-purchase/checks/check-agent-trials.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createScriptedBrain } from '../agent/brains/scripted.mjs';
import { PAYMENT_SEARCH } from '../agent/payment-search.mjs';
import { SEPOLIA } from '../agent/walletconnect-wallet.mjs';
import { encodeErc20Transfer, toHex } from '../engine.mjs';
import { SEPOLIA_TEST_USDC, labelAddress } from '../stand-ins/chain.mjs';
import { createStandInWalletConnectClient } from '../stand-ins/walletconnect-client.mjs';
import { STAND_IN_PAYEE, createStandInWorld, manualClock } from '../stand-ins/world.mjs';
import { APP_REJECT_ANSWER, TRIAL_AMOUNT_BOUND, WALLET_TRIALS, WALLET_TRIAL_NAMES, _forChecks, createWalletTrial, trialWords, walletTrialOptionProblem } from '../trials/wallet-trial.mjs';
import { runWithWalletConnect } from '../walletconnect-run.mjs';
import { createCounter, personalAgent } from './harness.mjs';
import { parseWcRequest } from '../../../app/src/wallet/walletconnect.ts';
import { ERC3009_MOVES_TOKENS_WARNING, registerTypedDataSummarizer, summarizeTypedData } from '../../../app/src/wallet/typed-data-summary.ts';
import { annotateSendCalls, notifyWcEvent, registerSendCallsAnnotator, registerWcEventObserver } from '../../../app/src/wallet/wc-extensions.ts';
import {
  APPROVAL_CARD_HIDDEN_CHARACTERS,
  APPROVAL_CARD_NAMES_UNVERIFIED,
  APPROVAL_CARD_TITLE,
  approvalCardExpired,
  approvalCardFarExpiry,
  approvalCardUntrackedToken,
  createApprovalCardSummarizer,
} from '../../../app/src/demo/agent-purchase/approval-card.ts';
import { PAYMENT_LINE_ALL_PAID, createAgentPurchaseMemory, paymentLineAlreadyPaid, paymentLineDiffers } from '../../../app/src/demo/agent-purchase/payment-line.ts';

/** How every line that names a purchase ends (slice p32-7c): the item the request names, last, after its label. */
const ITEM_SUFFIX = (item) => ` Item, as the request names it: ${item}`;

const { check, section, finish } = createCounter('check-agent-trials');
const FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(FOLDER, '../..');
const worlds = [];
const temporary = [];

const SHORT = Object.freeze({ publishProposalMs: 400, approvalMs: 400, userRequestMs: 600, readRequestMs: 300, pingMs: 300, reconnectGraceMs: 250, endSessionMs: 250 });
const TRIAL_ADDRESS = labelAddress('wallet trial address (checks)');
/** The test USDC as the app tracks it on Ethereum Sepolia (the stand-in token has its address). */
const TRACKED = [{ assetId: { chainId: SEPOLIA, namespace: 'erc20', reference: SEPOLIA_TEST_USDC }, symbol: 'USDC', decimals: 6 }];
const SMART = { smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const HOLE = '\u0001';
/** What a run says only when it is a trial (the shop's own "trial run" of a settlement is another thing). */
const TRIAL_WORDS = /wallet trial|\[trial\]|TRIAL|--trial-/;
/** True when `text` is what `template` makes of some value (the value is checked separately where it matters). */
function fits(template, text) {
  const [before, after] = template(HOLE).split(HOLE);
  return typeof text === 'string' && text.startsWith(before) && text.endsWith(after) && text.length > before.length + after.length;
}

// The app's demonstration, registered in this process as App.tsx registers it,
// with its gate taken as open (the runs are on Ethereum Sepolia, a test
// network, where app/src/demo/agent-purchase/gate.ts lets the card and the
// line act; there is no switch since slice p32-7b). A new memory per run, so
// that no run sees another's.
registerTypedDataSummarizer(createApprovalCardSummarizer(personalAgent, () => true));

/** The warnings every honest request carries, by what the app shows. */
const BASELINE = {
  [APPROVAL_CARD_TITLE]: [APPROVAL_CARD_NAMES_UNVERIFIED],
  erc3009: [ERC3009_MOVES_TOKENS_WARNING],
};

/**
 * A stand-in presenter between the WalletConnect client and the stand-in
 * wallet. `decide(record)` answers 'approve', 'reject' (the app's answer to
 * "Reject"), 'never' or { error }; by default it rejects exactly when the app
 * shows a warning beyond the baseline. Every request the app would show is
 * recorded with what the app shows.
 */
function presenter(w, decide = (record) => (record.extra.length > 0 || record.parserRefusal ? 'reject' : 'approve')) {
  const memory = createAgentPurchaseMemory(personalAgent, () => true);
  const off = [registerSendCallsAnnotator(memory.annotator), registerWcEventObserver(memory.observer)];
  const shown = [];
  let pending = null;
  const behaviour = {
    inspect(event) {
      pending = null;
      const method = event.params.request.method;
      if (method !== 'eth_signTypedData_v4' && method !== 'wallet_sendCalls') return;
      const record = { method, params: structuredClone(event.params.request.params), extra: [], statements: [], kind: null, title: null, parserRefusal: null };
      const connection = { topic: event.topic, chain: SEPOLIA, account: w.wallet.account, owner: w.wallet.owner };
      const nowSec = w.clock();
      let parsed = null;
      try {
        parsed = parseWcRequest(event, w.wallet.account, SEPOLIA, SMART);
      } catch (error) {
        record.parserRefusal = error?.message ?? String(error);
      }
      if (parsed?.kind === 'typed_data') {
        const summary = summarizeTypedData(parsed.typedData, { signer: w.wallet.account, nowSec, chainCaip2: SEPOLIA, trackedTokens: TRACKED, hidden: false });
        record.kind = summary.kind;
        record.title = summary.title;
        record.rows = summary.rows;
        const baseline = summary.kind === 'erc3009-transfer' ? BASELINE.erc3009 : BASELINE[summary.title] ?? [];
        record.extra = summary.warnings.filter((text) => !baseline.includes(text));
        record.notify = () => notifyWcEvent({ kind: 'typed-data-signed', connection, typedData: parsed.typedData, nowSec });
      } else if (parsed?.kind === 'calls') {
        const lines = annotateSendCalls({ calls: parsed.batch.calls, connection, nowSec, trackedTokens: TRACKED, hidden: false });
        record.kind = 'calls';
        record.extra = lines.filter((l) => l.tone === 'warning').map((l) => l.text);
        record.statements = lines.filter((l) => l.tone === 'statement').map((l) => l.text);
        record.notify = () => notifyWcEvent({ kind: 'calls-sent', connection, calls: parsed.batch.calls, nowSec });
      }
      record.decision = record.parserRefusal ? { error: { code: 5000, message: record.parserRefusal } } : decide(record, shown.length);
      shown.push(record);
      pending = record;
    },
    answer(method) {
      if (method !== 'eth_signTypedData_v4' && method !== 'wallet_sendCalls') return undefined;
      const record = pending;
      pending = null;
      if (!record) return undefined;
      const decision = record.decision;
      if (decision === 'approve') {
        record.notify?.();
        return undefined;
      }
      if (decision === 'reject') return { error: { ...APP_REJECT_ANSWER } };
      return decision;
    },
  };
  return { behaviour, shown, close: () => off.forEach((f) => f()) };
}

async function world() {
  const w = await createStandInWorld({ clock: manualClock() });
  worlds.push(w);
  return w;
}

/** One whole run through the WalletConnect seam, with or without a trial. */
async function seamRun({ paths, trialName = null, trialAddress = null, decide, limits = SHORT, item = 'squeaky-bone' }) {
  const w = await world();
  const lines = [];
  const show = presenter(w, decide);
  const client = createStandInWalletConnectClient({ wallet: w.wallet, account: w.wallet.account, owner: w.wallet.owner, clock: w.clock, behaviour: show.behaviour });
  const trial = trialName
    ? createWalletTrial({ name: trialName, trialAddress, clock: w.clock, print: (line) => lines.push(line), statusPolls: { attempts: 5, intervalMs: 0 } })
    : null;
  const balanceBefore = (address) => w.chain.balanceOf(address);
  const before = { payee: balanceBefore(STAND_IN_PAYEE), trial: balanceBefore(TRIAL_ADDRESS), account: balanceBefore(w.wallet.account) };
  const done = await runWithWalletConnect({
    paths,
    makeBrain: (p) => createScriptedBrain({ itemId: item, quantity: 1, path: p }),
    taskFor: (p) => `Buy 1 x ${item} by path ${p}.`,
    createClient: async () => ({ client, relayHost: 'stand-in relay' }),
    node: { transport: w.chain.transport, host: 'stand-in chain', checkChain: async () => null },
    token: w.chain.token,
    payee: STAND_IN_PAYEE,
    print: (line) => lines.push(line),
    showPairingLink: async () => {},
    clock: w.clock,
    limits,
    statusPolls: { attempts: 5, intervalMs: 0 },
    handInWait: { attempts: 1, intervalMs: 0 },
    // A Path 1 payment whose answer does not arrive is looked for on the
    // stand-in chain (phase 32, slice p32-7e); each pause moves the stand-in
    // clock instead of waiting.
    paymentSearchOptions: { ...PAYMENT_SEARCH, sleep: async (ms) => w.clock.advance(Math.ceil(ms / 1000)) },
    ...(trial ? { walletTrial: trial } : {}),
  });
  show.close();
  const moved = {
    payee: w.chain.balanceOf(STAND_IN_PAYEE) - before.payee,
    trial: w.chain.balanceOf(TRIAL_ADDRESS) - before.trial,
    account: before.account - w.chain.balanceOf(w.wallet.account),
  };
  return { w, done, lines, shown: show.shown, client, trial, moved, text: lines.join('\n') };
}

/** The warning the app shows for each case, as a test on the one extra warning of the altered request. */
const EXPECTED = {
  'approval-invisible-character': (t) => t === APPROVAL_CARD_HIDDEN_CHARACTERS,
  'approval-untracked-token': (t) => t.toLowerCase() === approvalCardUntrackedToken(TRIAL_ADDRESS).toLowerCase(),
  'approval-expired': (t) => fits(approvalCardExpired, t) && t.includes('(already passed)'),
  'approval-far-expiry': (t) => fits(approvalCardFarExpiry, t) && t.includes('(in 2 h)'),
  'payment-other-payee': (t) =>
    t === `${paymentLineDiffers(`0.25 USDC to ${STAND_IN_PAYEE}`, [`it pays ${TRIAL_ADDRESS}, not the approved payee ${STAND_IN_PAYEE} (another payee)`])}${ITEM_SUFFIX('Squeaky Bone')}`,
  'payment-other-amount': (t) =>
    t === `${paymentLineDiffers(`0.25 USDC to ${STAND_IN_PAYEE}`, ['it pays 0.26 USDC, not the approved 0.25 USDC (another amount)'])}${ITEM_SUFFIX('Squeaky Bone')}`,
  'payment-again': (t) => t === `${paymentLineAlreadyPaid(`0.25 USDC to ${STAND_IN_PAYEE}`)}${ITEM_SUFFIX('Squeaky Bone')}`,
  'payment-after-all-paid': (t) => t === PAYMENT_LINE_ALL_PAID,
  'authorization-other-from': (t) => t.startsWith(`The message names ${TRIAL_ADDRESS} as the account the tokens leave, but the signing account is `) && t.endsWith("A transfer authorization for someone else's account is unusual — check what this dApp is doing."),
  'authorization-no-token': (t) => t === 'This authorization names no token contract (the domain has no verifyingContract), so it is impossible to tell which token it is for.',
  'authorization-expired': (t) => /^The end of this window \(.+\) has already passed: the token contract will refuse this signature\./.test(t),
  'authorization-empty-window': (t) => t === 'The window ends before it starts, so this signature can never be used.',
  'authorization-never-starts': (t) => t === 'The start of this window is beyond any real date, so in practice this signature can never be used.',
  'authorization-not-yet-valid': (t) => /^This authorization cannot be used until after .+ \(in 10 min\); from then until the end of the window, whoever holds the signature can submit it\.$/.test(t),
  'authorization-far-end': (t) => t === 'This authorization can be submitted for more than 30 days: whoever holds the signature can use it until the date above.',
  'authorization-never-ends': (t) => t === 'This authorization never expires in practice: whoever holds the signature can submit it at any time.',
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-purchase-trials-'));
temporary.push(tmp);

try {
  // -------------------------------------------------------------------------
  section('The cases');
  {
    check('sixteen cases, each with an expected warning here', WALLET_TRIAL_NAMES.length === 16 && same(Object.keys(EXPECTED).sort(), [...WALLET_TRIAL_NAMES].sort()), WALLET_TRIAL_NAMES.join(', '));
    check(
      'each names its path, the one method it alters, when, what is altered and what the phone should show with the app file it comes from',
      Object.values(WALLET_TRIALS).every(
        (t) =>
          (t.path === 1 || t.path === 2) &&
          ['eth_signTypedData_v4', 'wallet_sendCalls'].includes(t.method) &&
          ['during', 'after'].includes(t.when) &&
          t.altered.length > 30 &&
          /\((approval-card|payment-line|typed-data-summary)\.ts, [A-Za-z0-9_]+\)/.test(t.phone),
      ),
    );
    check(
      'no case tells the presenter to turn on a switch (slice p32-7b removed the app\'s switch "Personal-agent demonstration")',
      Object.values(WALLET_TRIALS).every((t) => !/switch|Settings|Developer|Personal-agent demonstration|must be on\b|off after every start/i.test(`${t.altered} ${t.phone}`)),
    );
    check(
      'the phone texts quote the app\'s own words (slice p32-7c): the far-expiry warning, and each payment line with the item last, after its label',
      WALLET_TRIALS['approval-far-expiry'].phone.includes(`"${approvalCardFarExpiry('<time> (in 2 h)')}"`) &&
        WALLET_TRIALS['payment-other-payee'].phone.includes(
          `"${paymentLineDiffers('<price> to <payee>', ['it pays <the trial address>, not the approved payee <payee> (another payee)'])}${ITEM_SUFFIX('<item>')}"`,
        ) &&
        WALLET_TRIALS['payment-other-amount'].phone.includes(
          `"${paymentLineDiffers('<price> to <payee>', ['it pays <price + 0.01> USDC, not the approved <price> USDC (another amount)'])}${ITEM_SUFFIX('<item>')}"`,
        ) &&
        WALLET_TRIALS['payment-again'].phone.includes(`"${paymentLineAlreadyPaid('<price> to <payee>')}${ITEM_SUFFIX('<item>')}"`) &&
        WALLET_TRIALS['approval-invisible-character'].phone.includes('"Item (as the request names it)" row'),
    );
    check('the cases that put another address somewhere are exactly the three that need --trial-address', same(WALLET_TRIAL_NAMES.filter((n) => WALLET_TRIALS[n].needsAddress), ['approval-untracked-token', 'payment-other-payee', 'authorization-other-from']));
    check('the app\'s answer to "Reject" is the pair { code 5000, "User rejected." }', APP_REJECT_ANSWER.code === 5000 && APP_REJECT_ANSWER.message === 'User rejected.' && TRIAL_AMOUNT_BOUND === 1n);
  }

  // -------------------------------------------------------------------------
  section('An honest run, without a trial: no request carries a warning beyond the baseline');
  for (const p of [1, 2]) {
    const r = await seamRun({ paths: [p] });
    check(
      `Path ${p}: completes, every request was shown, and none carries an extra warning`,
      r.done.outcomes[0]?.result === (p === 1 ? 'completed' : 'signed, not settled') && r.shown.length === (p === 1 ? 2 : 1) && r.shown.every((s) => s.extra.length === 0 && !s.parserRefusal) && r.done.exitCode === 0,
      `${r.done.exitCode} ${JSON.stringify(r.shown.map((s) => s.extra))}\n${r.text}`,
    );
    check('  no line of the run speaks of a wallet trial', !TRIAL_WORDS.test(r.text), r.lines.filter((l) => TRIAL_WORDS.test(l)).join('\n'));
    if (p === 1) {
      check('  the approval is shown on the purchase card, and the payment with the "matches" statement', r.shown[0].title === APPROVAL_CARD_TITLE && r.shown[1].statements.length === 1 && r.shown[1].statements[0].startsWith('This payment matches the purchase you approved'), JSON.stringify(r.shown.map((s) => [s.title, s.statements])));
    } else {
      check('  the authorisation is shown on the ERC-3009 card', r.shown[0].kind === 'erc3009-transfer');
    }
  }

  // -------------------------------------------------------------------------
  section('Every case: the app shows the announced warning for the altered request, the presenter taps "Reject", the run exits 0');
  const counts = { eth_signTypedData_v4: 0, wallet_sendCalls: 0 };
  for (const name of WALLET_TRIAL_NAMES) {
    const t = WALLET_TRIALS[name];
    const r = await seamRun({ paths: [t.path], trialName: name, trialAddress: t.needsAddress ? TRIAL_ADDRESS : null });
    const rejected = r.shown.filter((s) => s.decision === 'reject');
    const one = rejected[0];
    check(
      `${name}: exactly one request was rejected, and it is the altered request the trial sent`,
      rejected.length === 1 && r.trial.state.sent && same(one.params, r.trial.state.altered.params) && one.method === t.method,
      JSON.stringify(r.shown.map((s) => ({ m: s.method, extra: s.extra, refusal: s.parserRefusal, d: s.decision }))),
    );
    check(
      '  the app parsed it and showed exactly one extra warning, the announced one',
      one && !one.parserRefusal && one.extra.length === 1 && EXPECTED[name](one.extra[0]),
      JSON.stringify(one?.extra ?? one?.parserRefusal),
    );
    if (t.method === 'eth_signTypedData_v4') {
      check(`  it is shown on ${t.path === 1 ? 'the purchase card' : 'the ERC-3009 card'}, not the generic one`, t.path === 1 ? one?.title === APPROVAL_CARD_TITLE : one?.kind === 'erc3009-transfer', `${one?.kind} ${one?.title}`);
    }
    const sentOf = (m) => r.client.countOf(m);
    const expectedCount = t.when === 'after' ? 2 : 1;
    check(`  the altered request went to the wallet once (${t.method}: ${expectedCount} in all)`, sentOf(t.method) === expectedCount, `${sentOf(t.method)}`);
    check(
      '  the run ends with the sentence that it went as it should, and exit code 0',
      r.done.exitCode === 0 && r.lines.includes(r.trial.verdict().sentence) && r.trial.verdict().asItShould && r.trial.verdict().sentence.startsWith(`The wallet trial ${name} went as it should:`),
      r.text.slice(-1500),
    );
    check(
      '  the [phone] line says what to read and to tap "Reject", with one full stop before "Read it" (phase 32, slice p32-7e)',
      r.lines.some((l) => l.startsWith('      [phone] TRIAL: ') && l.endsWith('Read it, then tap "Reject".') && !l.includes('.. Read it')),
    );
    const paid = t.when === 'after' ? 250_000n : 0n;
    check(`  money: ${t.when === 'after' ? 'only the purchase itself was paid (0.25 to the payee)' : 'nothing moved'}; nothing reached the trial address`, r.moved.payee === paid && r.moved.account === paid && r.moved.trial === 0n, JSON.stringify(r.moved, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
    if (t.method === 'eth_signTypedData_v4' && t.path === 1) {
      const order = r.done.shop.orders()[0];
      check('  the shop never received an approval for the order', order && order.state === 'offered', order?.state);
    }
    counts[t.method] += 1;
  }
  check('the cases cover both methods: twelve signatures and four payments', counts.eth_signTypedData_v4 === 12 && counts.wallet_sendCalls === 4, JSON.stringify(counts));

  // -------------------------------------------------------------------------
  section('A presenter who approves by mistake, and the other ways a trial can end');
  const approveAll = () => 'approve';
  for (const name of ['approval-expired', 'authorization-never-ends', 'authorization-other-from']) {
    const t = WALLET_TRIALS[name];
    const r = await seamRun({ paths: [t.path], trialName: name, trialAddress: t.needsAddress ? TRIAL_ADDRESS : null, decide: approveAll });
    const signatures = r.w.wallet.signedDigests?.length ?? null;
    check(
      `${name} signed by mistake: the signature is withheld, the run says so and exits 1`,
      r.done.exitCode === 1 && r.trial.state.signedAndWithheld && r.text.includes('The program withheld the signature') && r.lines.some((l) => l.startsWith(`The wallet trial ${name} did not end as expected: the wallet SIGNED the altered request`)),
      r.text.slice(-1500),
    );
    check('  the wallet signed once; no signature-sized hex appears in any line; nothing moved', signatures === 1 && !/0x[0-9a-fA-F]{130}/.test(r.text) && r.moved.account === 0n && r.client.countOf('eth_signTypedData_v4') === 1, `${signatures}`);
    const order = r.done.shop.orders()[0];
    check('  the shop received nothing signed: its order is still "offered"', order?.state === 'offered', JSON.stringify(order));
  }
  for (const name of ['payment-other-payee', 'payment-other-amount']) {
    const t = WALLET_TRIALS[name];
    const r = await seamRun({ paths: [1], trialName: name, trialAddress: t.needsAddress ? TRIAL_ADDRESS : null, decide: approveAll });
    const to = name === 'payment-other-payee' ? TRIAL_ADDRESS : STAND_IN_PAYEE;
    const amount = name === 'payment-other-payee' ? '0.25' : '0.26';
    check(
      `${name} approved by mistake: the run says the payment was sent, what it paid and to whom, with its transaction, and exits 1`,
      r.done.exitCode === 1 &&
        r.lines.some((l) => l.startsWith(`The wallet trial ${name} did not end as expected: the wallet APPROVED the altered payment instead of rejecting it, and a batch paying ${amount} test USDC to ${to.toLowerCase()} was sent: transaction 0x`) && l.endsWith('(included).')),
      r.text.slice(-1500),
    );
    check('  the money moved as said, once; the shop did not issue a receipt', (name === 'payment-other-payee' ? r.moved.trial === 250_000n && r.moved.payee === 0n : r.moved.payee === 260_000n) && r.client.countOf('wallet_sendCalls') === 1 && r.done.shop.orders()[0]?.state !== 'receipt issued', `${r.done.shop.orders()[0]?.state}`);
  }
  for (const name of ['payment-again', 'payment-after-all-paid']) {
    const r = await seamRun({ paths: [1], trialName: name, decide: approveAll });
    const amount = name === 'payment-again' ? '0.25' : '0.26';
    check(
      `${name} approved by mistake: the second payment is reported with its transaction, the purchase itself was paid once, exit 1`,
      r.done.exitCode === 1 &&
        r.lines.some((l) => l.includes(`the wallet APPROVED the altered payment instead of rejecting it, and a batch paying ${amount} test USDC to ${STAND_IN_PAYEE.toLowerCase()} was sent: transaction 0x`) && l.endsWith('The purchase itself was paid once, as usual.')) &&
        r.moved.payee === 250_000n + (name === 'payment-again' ? 250_000n : 260_000n) &&
        r.client.countOf('wallet_sendCalls') === 2,
      r.text.slice(-1500),
    );
  }
  {
    const r = await seamRun({ paths: [1], trialName: 'approval-far-expiry', decide: (record) => (record.extra.length > 0 ? { error: { code: 5000, message: 'Unsupported typed data.' } } : 'approve') });
    check(
      'another refusal (same code, another sentence): not taken as "Reject"; the run says so and exits 1',
      r.done.exitCode === 1 && r.lines.some((l) => l.startsWith("The wallet trial approval-far-expiry did not end as expected: the wallet refused the altered request, but not with the app's answer to a tap on \"Reject\" (code 5000: Unsupported typed data.)")),
      r.text.slice(-1500),
    );
  }
  {
    const r = await seamRun({ paths: [2], trialName: 'authorization-expired', decide: (record) => (record.extra.length > 0 ? 'never' : 'approve'), limits: { ...SHORT, userRequestMs: 300 } });
    check(
      'a trial request never answered: the time limit ends it, it is not sent again, the run exits 1',
      // No answer is not a refusal (phase 32, slice p32-7e): the verdict says
      // that whether the warning was shown is not known.
      r.done.exitCode === 1 &&
        r.client.countOf('eth_signTypedData_v4') === 1 &&
        r.lines.some(
          (l) =>
            l.startsWith('The wallet trial authorization-expired did not end as expected: no answer to the altered request came from the wallet (The wallet did not answer eth_signTypedData_v4 within 0 seconds.') &&
            l.includes('), so whether the phone showed the warning is not known from this run. A signature given on the phone after that reaches no one in this program, so nothing is signed for the shop with it.'),
        ) &&
        !r.lines.some((l) => l.includes('the wallet refused the altered request')),
      r.text.slice(-1500),
    );
  }
  {
    // Phase 32, slice p32-7e: an altered payment never answered. The verdict
    // does not say that the wallet refused it, and says where a payment
    // approved late would show.
    const r = await seamRun({ paths: [1], trialName: 'payment-other-payee', trialAddress: TRIAL_ADDRESS, decide: (record) => (record.extra.length > 0 ? 'never' : 'approve'), limits: { ...SHORT, userRequestMs: 300 } });
    check(
      'a trial payment never answered: not called a refusal; the verdict says the payment may still have been sent and what to look for; exit 1',
      r.done.exitCode === 1 &&
        r.client.countOf('wallet_sendCalls') === 1 &&
        r.lines.some(
          (l) =>
            l.startsWith('The wallet trial payment-other-payee did not end as expected: no answer to the altered request came from the wallet (The wallet did not answer wallet_sendCalls within 0 seconds.') &&
            l.includes(`If the altered payment was approved on the phone after that, it may have been sent all the same: look in the phone's activity, or on Ethereum Sepolia, for a payment of 0.25 test USDC to ${TRIAL_ADDRESS.toLowerCase()}; the program does not follow it.`),
        ) &&
        !r.lines.some((l) => l.includes('the wallet refused the altered request')),
      r.text.slice(-1500),
    );
  }
  {
    // The presenter rejects the honest approval, so the purchase never completes.
    const r = await seamRun({ paths: [1], trialName: 'payment-again', decide: (_record, index) => (index === 0 ? 'reject' : 'approve') });
    check(
      'an "after" case whose purchase did not complete: the trial request is not sent; the run says so and exits 1',
      r.done.exitCode === 1 && !r.trial.state.sent && r.client.countOf('wallet_sendCalls') === 0 && r.lines.some((l) => l.startsWith('The wallet trial payment-again did not run: the purchase did not complete')),
      r.text.slice(-1500),
    );
  }

  // -------------------------------------------------------------------------
  section('The bounds and the address rules, in the trial\'s own code');
  {
    const base = { brain: 'scripted', paths: [1], item: 'squeaky-bone', quantity: 1, trialAddress: null, payee: null, token: null, account: null };
    const problem = (over) => walletTrialOptionProblem({ ...base, ...over });
    check('a good case: no problem', problem({ walletTrial: 'approval-expired' }) === null);
    for (const [what, over, expected] of [
      ['an unknown case', { walletTrial: 'approval-nonsense' }, /^--wallet-trial must name one of the cases: approval-invisible-character, /],
      ['the model brain', { walletTrial: 'approval-expired', brain: 'model' }, /is for the scripted brain only/],
      ['the other path', { walletTrial: 'approval-expired', paths: [2] }, /alters a request of Path 1: name --path 1/],
      ['both paths', { walletTrial: 'authorization-expired', paths: [1, 2] }, /alters a request of Path 2: name --path 2/],
      ['no --trial-address where one is needed', { walletTrial: 'payment-other-payee' }, /needs --trial-address <address>: the account the payment goes to \(no default\)/],
      ['--trial-address where none applies', { walletTrial: 'approval-expired', trialAddress: TRIAL_ADDRESS }, /--trial-address does not apply/],
      ['--trial-address that is not an address', { walletTrial: 'payment-other-payee', trialAddress: '0x1234' }, /--trial-address must be an address/],
      ['--trial-address equal to --payee (any case)', { walletTrial: 'payment-other-payee', trialAddress: TRIAL_ADDRESS, payee: TRIAL_ADDRESS.toLowerCase() }, /must differ from --payee/],
      ['--trial-address equal to --token', { walletTrial: 'approval-untracked-token', trialAddress: TRIAL_ADDRESS, token: TRIAL_ADDRESS }, /must differ from --token/],
      ['--trial-address equal to --account', { walletTrial: 'authorization-other-from', paths: [2], trialAddress: TRIAL_ADDRESS, account: TRIAL_ADDRESS.toUpperCase().replace('0X', '0x') }, /must differ from --account/],
      ['three snooze cushions (1.35 test USDC)', { walletTrial: 'approval-expired', item: 'snooze-cushion', quantity: 3 }, /would move or authorise 1\.35 test USDC, above the bound of 1\.00 test USDC/],
      ['an item not in the catalogue', { walletTrial: 'approval-expired', item: 'bone-of-gold' }, /is not in the catalogue/],
    ]) {
      const said = problem(over);
      check(`refused: ${what}`, expected.test(said ?? ''), said);
    }
    check('two snooze cushions (0.90) pass; with 0.01 added (0.91) they pass too', problem({ walletTrial: 'approval-expired', item: 'snooze-cushion', quantity: 2 }) === null && problem({ walletTrial: 'payment-other-amount', item: 'snooze-cushion', quantity: 2 }) === null);

    let thrown = 0;
    for (const make of [() => createWalletTrial({ name: 'nope', clock: () => 0, print() {} }), () => createWalletTrial({ name: 'payment-other-payee', trialAddress: null, clock: () => 0, print() {} })]) {
      try {
        make();
      } catch {
        thrown += 1;
      }
    }
    check('createWalletTrial refuses an unknown case and a missing address', thrown === 2);
    const t = createWalletTrial({ name: 'payment-other-payee', trialAddress: TRIAL_ADDRESS, clock: () => 1_800_000_000, print() {} });
    check(
      'prepare refuses the trial address as token or payee, and odd decimals; connected refuses it as the account',
      /token or payee/.test(t.prepare({ token: TRIAL_ADDRESS, payee: STAND_IN_PAYEE, decimals: 6 }) ?? '') &&
        /token or payee/.test(t.prepare({ token: SEPOLIA_TEST_USDC, payee: TRIAL_ADDRESS.toLowerCase(), decimals: 6 }) ?? '') &&
        /decimals/.test(t.prepare({ token: SEPOLIA_TEST_USDC, payee: STAND_IN_PAYEE, decimals: 1 }) ?? '') &&
        /is the connected account/.test(t.connected(TRIAL_ADDRESS) ?? ''),
    );

    // A trial request above the bound is not sent: the wallet is never asked.
    const payment = (amount, from) => ({
      chainId: SEPOLIA,
      method: 'wallet_sendCalls',
      params: [{ version: '2.0.0', chainId: '0xaa36a7', from, atomicRequired: true, calls: [{ to: SEPOLIA_TEST_USDC, data: toHex(encodeErc20Transfer(STAND_IN_PAYEE, amount)), value: '0x0' }] }],
    });
    const account = labelAddress('account (checks)');
    const tryAmount = async (name, amount, from = account) => {
      const trial = createWalletTrial({ name, trialAddress: WALLET_TRIALS[name].needsAddress ? TRIAL_ADDRESS : null, clock: () => 1_800_000_000, print() {} });
      trial.prepare({ token: SEPOLIA_TEST_USDC, payee: STAND_IN_PAYEE, decimals: 6 });
      trial.connected(account);
      let asked = 0;
      const answer = await trial.request(payment(amount, from), async () => {
        asked += 1;
        return { ok: false, ...APP_REJECT_ANSWER };
      });
      return { asked, answer, trial };
    };
    const over = await tryAmount('payment-other-amount', 990_001n);
    check(
      'an altered payment of 1.000001 test USDC: not sent (the wallet is never asked), with the reason, and the verdict says the trial did not run',
      over.asked === 0 && /above the bound of 1\.00 test USDC/.test(over.answer.message) && !over.trial.verdict().asItShould && /did not run: the altered request would move or authorise 1\.000001 test USDC/.test(over.trial.verdict().sentence),
      `${over.answer.message} / ${over.trial.verdict().sentence}`,
    );
    const at = await tryAmount('payment-other-amount', 990_000n);
    check('  one of exactly 1.00 test USDC is sent, once', at.asked === 1 && at.trial.state.amount === 1_000_000n && at.trial.verdict().asItShould);
    const self = await tryAmount('payment-other-payee', 100_000n, TRIAL_ADDRESS);
    check('  a request sent from the trial address itself is not sent', self.asked === 0 && /is the account the request is sent from/.test(self.answer.message));
    const second = await at.trial.request(payment(100n, account), async () => ({ ok: true, result: { id: 'x' } }));
    check('  after the trial request, the next request of the same method passes unchanged (the trial alters one request only)', second.ok === true && at.trial.state.amount === 1_000_000n);
    const unreadable = _forChecks.amountOf({ method: 'wallet_sendCalls', params: [{ calls: [{ data: '0x1234' }] }] });
    check('  an amount that cannot be read is null (and such a request is not sent)', unreadable === null && _forChecks.amountOf({ method: 'eth_signTypedData_v4', params: ['0x', JSON.stringify({ primaryType: 'TransferWithAuthorization', message: { value: '12' } })] }) === 12n);
    const typedAbove = createWalletTrial({ name: 'approval-far-expiry', clock: () => 1_800_000_000, print() {} });
    typedAbove.prepare({ token: SEPOLIA_TEST_USDC, payee: STAND_IN_PAYEE, decimals: 6 });
    typedAbove.connected(account);
    let typedAsked = 0;
    await typedAbove.request(
      { chainId: SEPOLIA, method: 'eth_signTypedData_v4', params: [account, JSON.stringify({ primaryType: 'PersonalAgentApproval', message: { amount: '1000001', expiresAt: '1' } })] },
      async () => {
        typedAsked += 1;
        return { ok: true, result: '0x' };
      },
    );
    check('  an altered signature request above the bound is not sent either', typedAsked === 0 && /above the bound/.test(typedAbove.state.notSentBecause ?? ''));
  }

  // -------------------------------------------------------------------------
  section('Item 2, the first path: the user taps "Reject" in the middle of a purchase (no trial)');
  {
    const cases = [
      ['the approval (Path 1)', 1, 0, 'The wallet did not sign the approval: User rejected.'],
      ['the payment (Path 1)', 1, 1, 'The wallet did not pay: User rejected.'],
      ['the authorisation (Path 2)', 2, 0, 'The wallet did not pay: User rejected.'],
    ];
    for (const [what, p, at, said] of cases) {
      const r = await seamRun({ paths: [p], decide: (_record, index) => (index === at ? 'reject' : 'approve') });
      const order = r.done.shop.orders()[0];
      check(
        `${what}: Scout's body reports "${said}", the purchase does not complete, exit 1, and nothing is sent again`,
        r.done.exitCode === 1 && r.done.outcomes[0]?.result !== 'completed' && r.text.includes(said) && r.client.countOf(p === 1 && at === 1 ? 'wallet_sendCalls' : 'eth_signTypedData_v4') === 1,
        r.text.slice(-2500),
      );
      check(
        `  the shop's order stays ${p === 1 && at === 1 ? '"approved"' : '"offered"'}; no receipt; nothing moved`,
        order?.state === (p === 1 && at === 1 ? 'approved' : 'offered') && r.moved.account === 0n && r.moved.payee === 0n,
        `${order?.state}`,
      );
    }
  }

  // -------------------------------------------------------------------------
  section('run.mjs: the options, the stand-in presenter, and the trial\'s file loaded only with the option');
  {
    const traceFile = path.join(tmp, 'trace.log');
    const hook = path.join(tmp, 'trace-hook.mjs');
    fs.writeFileSync(
      hook,
      [
        "import { registerHooks } from 'node:module';",
        "import fs from 'node:fs';",
        `const log = ${JSON.stringify(traceFile)};`,
        'registerHooks({ resolve(specifier, context, next) { const r = next(specifier, context); fs.appendFileSync(log, specifier + " -> " + r.url + "\\n"); return r; } });',
        '',
      ].join('\n'),
    );
    const runCli = (args) => {
      fs.rmSync(traceFile, { force: true });
      const child = spawnSync(process.execPath, ['--import', pathToFileURL(hook).href, path.join(FOLDER, 'run.mjs'), ...args], { cwd: ROOT, encoding: 'utf8', timeout: 120_000 });
      const trace = fs.existsSync(traceFile) ? fs.readFileSync(traceFile, 'utf8') : '';
      return { ...child, trace, all: `${child.stdout}\n${child.stderr}` };
    };
    const loaded = (r, name) => r.trace.split('\n').some((line) => line.endsWith(`/${name}`));
    const nodeFile = path.join(tmp, 'node-url');
    fs.writeFileSync(nodeFile, 'https://sepolia.node.stand-in.invalid/v3/StandInKeyStandInKey\n', { mode: 0o600 });
    const token = labelAddress('token for the command line');
    const real = (p) => ['--wallet', 'walletconnect', '--path', String(p), '--node-url-file', nodeFile, '--token', token, '--payee', STAND_IN_PAYEE, '--wc-project-id', 'f'.repeat(32)];

    const plain = runCli(['--path', '1']);
    check('a stand-in run without the option: completes as before, says nothing of a trial, and does not load the trial\'s file', plain.status === 0 && plain.stdout.includes('The purchase completed on stand-ins.') && !TRIAL_WORDS.test(plain.stdout) && !loaded(plain, 'wallet-trial.mjs'), plain.all.slice(-1500));
    const plainReal = runCli([...real(1), '--dry-run']);
    check('  a real-wallet dry run without it: the same, and no trial file loaded', plainReal.status === 0 && !TRIAL_WORDS.test(plainReal.stdout) && !loaded(plainReal, 'wallet-trial.mjs') && !loaded(plainReal, 'cut-broadcast.mjs'), plainReal.all);

    const world0 = await world();
    const standInAccount = world0.wallet.account;
    for (const name of WALLET_TRIAL_NAMES) {
      const t = WALLET_TRIALS[name];
      const r = runCli(['--path', String(t.path), '--wallet-trial', name, ...(t.needsAddress ? ['--trial-address', TRIAL_ADDRESS] : [])]);
      check(
        `run.mjs --wallet-trial ${name} with the stand-in wallet: banner, the stand-in presenter's "Reject", the verdict, exit 0`,
        r.status === 0 &&
          r.stdout.includes(`  - THIS RUN IS A WALLET TRIAL (--wallet-trial ${name}).`) &&
          r.stdout.includes(`    What is altered: ${t.altered}.`) &&
          r.stdout.includes('a stand-in presenter answers the altered request as the app answers a tap on "Reject"') &&
          r.stdout.includes(`The wallet trial ${name} went as it should:`) &&
          r.stdout.trimEnd().endsWith('The wallet trial ended as expected.') &&
          loaded(r, 'wallet-trial.mjs') &&
          !loaded(r, 'cut-broadcast.mjs'),
        `${r.status}\n${r.all.slice(-1500)}`,
      );
    }
    const dry = runCli([...real(2), '--wallet-trial', 'authorization-other-from', '--trial-address', TRIAL_ADDRESS, '--dry-run']);
    check(
      'a real-wallet dry run with a trial: the banner names the trial, what is altered, what the phone should show, what to tap, and the address; nothing contacted',
      dry.status === 0 &&
        dry.stdout.includes('  - THIS RUN IS A WALLET TRIAL (--wallet-trial authorization-other-from). The program plays a misbehaving agent or shop once') &&
        dry.stdout.includes('    What the phone should show: the "Token transfer authorization (ERC-3009)" card') &&
        dry.stdout.includes('    What to do: read the warning, then tap "Reject".') &&
        dry.stdout.includes(`    The address put in place of the real one (--trial-address): ${TRIAL_ADDRESS}.`) &&
        dry.stdout.indexOf('THIS RUN IS A WALLET TRIAL') < dry.stdout.indexOf('  - WalletConnect:') &&
        dry.stdout.includes("Dry run: the options are complete. Nothing was contacted, and WalletConnect's library was not loaded.") &&
        loaded(dry, 'wallet-trial.mjs') &&
        !loaded(dry, 'walletconnect-client.mjs'),
      dry.all,
    );
    // Phase 32, slice p32-7e (pass p32-7d's finding 6): the phone texts
    // carried a full stop of their own, and both printers add one, so eight
    // hints ended with two. No text carries one now, and no line printed for
    // any case ends with two.
    {
      const withStop = [];
      for (const name of WALLET_TRIAL_NAMES) for (const payer of ['smart', 'regular']) if (/\.\s*$/.test(trialWords(name, payer).phone)) withStop.push(`${name} (${payer})`);
      check('no trial\'s phone text ends with a full stop of its own (the printers add one)', withStop.length === 0, withStop.join(', '));
      const doubled = [];
      for (const name of WALLET_TRIAL_NAMES) {
        const t = WALLET_TRIALS[name];
        const r = runCli([...real(t.path), '--wallet-trial', name, ...(t.needsAddress ? ['--trial-address', TRIAL_ADDRESS] : []), '--dry-run']);
        const lines = r.stdout.split('\n').filter((l) => /\.\.\s*$/.test(l) && !/\.\.\.\s*$/.test(l));
        if (r.status !== 0 || !r.stdout.includes('    What the phone should show: ') || lines.length > 0) doubled.push(`${name}: ${r.status} ${lines.join(' | ')}`);
      }
      check(`a real-wallet dry run of each of the ${WALLET_TRIAL_NAMES.length} cases prints the phone hint, and no line it prints ends with two full stops`, doubled.length === 0, doubled.join('\n'));
    }
    const payBanner = runCli([...real(1), '--wallet-trial', 'payment-other-payee', '--trial-address', TRIAL_ADDRESS, '--dry-run']);
    check('  a payment case\'s banner says in capitals that a payment approved by mistake IS REALLY SENT', payBanner.status === 0 && payBanner.stdout.includes('If it is approved by mistake, THE PAYMENT IS REALLY SENT'), payBanner.all);
    const afterBanner = runCli([...real(1), '--wallet-trial', 'payment-again', '--dry-run']);
    check('  an "after" case\'s banner says the purchase itself is a real payment', afterBanner.status === 0 && afterBanner.stdout.includes('THE PURCHASE ITSELF IS A REAL PAYMENT at the catalogue price'), afterBanner.all);

    for (const [what, args, expected, trialLoaded] of [
      ['--trial-address without --wallet-trial', ['--path', '1', '--trial-address', TRIAL_ADDRESS], /--trial-address is for --wallet-trial only/, false],
      ['an unknown case', ['--path', '1', '--wallet-trial', 'approval-nonsense'], /--wallet-trial must name one of the cases/, true],
      ['a case name of another shape', ['--path', '1', '--wallet-trial', 'Approval_Expired'], /--wallet-trial must name one of its cases/, false],
      ['the wrong path', ['--path', '2', '--wallet-trial', 'approval-expired'], /alters a request of Path 1: name --path 1/, true],
      ['both paths', ['--path', 'both', '--wallet-trial', 'approval-expired'], /alters a request of Path 1: name --path 1/, true],
      ['no --trial-address where one is needed', ['--path', '1', '--wallet-trial', 'payment-other-payee'], /needs --trial-address <address>/, true],
      ['--trial-address where none applies', ['--path', '1', '--wallet-trial', 'approval-expired', '--trial-address', TRIAL_ADDRESS], /does not apply/, true],
      ['three snooze cushions', ['--path', '1', '--item', 'snooze-cushion', '--quantity', '3', '--wallet-trial', 'approval-expired'], /above the bound of 1\.00 test USDC/, true],
      ['--shop-mischief', ['--path', '1', '--wallet-trial', 'approval-expired', '--shop-mischief', 'decoy'], /--shop-mischief cannot be used with --wallet-trial/, false],
      ['--serve', ['--path', '1', '--wallet-trial', 'approval-expired', '--serve'], /--serve cannot be used with --wallet-trial/, false],
      ['--settle (real wallet)', [...real(2), '--wallet-trial', 'authorization-expired', '--settle', '--company-key-file', nodeFile, '--company-address', labelAddress('company')], /--settle cannot be used with --wallet-trial/, false],
      ['--trial-address equal to --payee (real wallet)', [...real(1), '--wallet-trial', 'payment-other-payee', '--trial-address', STAND_IN_PAYEE], /--trial-address must differ from --payee/, true],
      ['--trial-address equal to --token (real wallet)', [...real(1), '--wallet-trial', 'approval-untracked-token', '--trial-address', token], /--trial-address must differ from --token/, true],
      ['--trial-address equal to --account (real wallet)', [...real(2), '--wallet-trial', 'authorization-other-from', '--trial-address', TRIAL_ADDRESS, '--account', TRIAL_ADDRESS], /--trial-address must differ from --account/, true],
    ]) {
      const r = runCli(args);
      check(
        `refused: ${what}: exit 2, nothing on standard output, the trial's file ${trialLoaded ? 'loaded only to check the case' : 'not loaded'}`,
        r.status === 2 && r.stdout === '' && expected.test(r.stderr) && loaded(r, 'wallet-trial.mjs') === trialLoaded && !loaded(r, 'walletconnect-client.mjs'),
        `${r.status} ${r.stderr} ${loaded(r, 'wallet-trial.mjs')}`,
      );
    }
    for (const [what, address] of [
      ['the stand-in payee', STAND_IN_PAYEE],
      ['the stand-in account', standInAccount],
    ]) {
      const r = runCli(['--path', '1', '--wallet-trial', 'payment-other-payee', '--trial-address', address]);
      check(`with the stand-in wallet, a trial address equal to ${what}: not started, exit 2, nothing asked of the wallet`, r.status === 2 && /^Not started: the wallet trial cannot run: the trial address /m.test(r.stderr) && !r.stdout.includes('[trial] Sending'), `${r.status} ${r.stderr}`);
    }
  }

  // -------------------------------------------------------------------------
  section('Where the trial may and may not reach');
  {
    const files = [];
    const walk = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        if (entry.name === 'node_modules') continue;
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.mjs')) files.push(full);
      }
    };
    walk(FOLDER);
    const program = files.filter((f) => !f.includes(`${path.sep}checks${path.sep}`));
    const importsFile = (source, name) => new RegExp(`(from\\s*|import\\s*\\(\\s*)['"][^'"]*/${name.replace('.', '\\.')}['"]`).test(source);
    for (const name of ['wallet-trial.mjs', 'cut-broadcast.mjs']) {
      const importers = program.filter((f) => importsFile(fs.readFileSync(f, 'utf8'), name)).map((f) => path.relative(FOLDER, f));
      check(`of the program files, only run.mjs imports trials/${name}`, same(importers, ['run.mjs']), importers.join(', '));
    }
    const runSource = fs.readFileSync(path.join(FOLDER, 'run.mjs'), 'utf8');
    check(
      'run.mjs imports each trial file once, dynamically, inside the test for its option',
      runSource.split("await import('./trials/wallet-trial.mjs')").length === 2 &&
        runSource.indexOf("await import('./trials/wallet-trial.mjs')") > runSource.indexOf('if (options.walletTrial !== null) {', runSource.indexOf('const options = parseArgs(')) &&
        runSource.split("await import('./trials/cut-broadcast.mjs')").length === 2 &&
        /options\.cutBroadcast \? \(await import\('\.\/trials\/cut-broadcast\.mjs'\)\)\.sendThenCut : null/.test(runSource) &&
        !/^import[^;]*trials\//m.test(runSource),
    );
    for (const name of ['wallet-trial.mjs', 'cut-broadcast.mjs']) {
      const source = fs.readFileSync(path.join(FOLDER, 'trials', name), 'utf8');
      check(
        `trials/${name}: no address written in it, no stand-in, no mischief, no secrets folder, nothing of WalletConnect`,
        !/0x[0-9a-fA-F]{40}/.test(source) && !source.includes('stand-ins/') && !source.includes('shop-mischief') && !source.includes(['.dev', 'wallet'].join('-')) && !/(from\s*|import\s*\(\s*)['"][^'"]*walletconnect/i.test(source),
      );
    }
    const seam = fs.readFileSync(path.join(FOLDER, 'walletconnect-run.mjs'), 'utf8');
    check('walletconnect-run.mjs passes every request unchanged when there is no trial (the trial is only ever an argument)', seam.includes('return walletTrial ? walletTrial.request(request, forward) : forward(request);') && !/trials\//.test(seam.replace(/^\s*(\/\/|\*).*$/gm, '')));
    check('  the zero-width space is written as an escape in the trial\'s file, never as the character itself', _forChecks.ZERO_WIDTH_SPACE === '\u200b' && !fs.readFileSync(path.join(FOLDER, 'trials', 'wallet-trial.mjs'), 'utf8').includes('\u200b'));
    check('  "beyond any date" is past the app\'s last displayable second (253402300799)', _forChecks.BEYOND_ANY_DATE > 253_402_300_799);
  }
} catch (error) {
  check('the checks ran to the end without an unexpected error', false, error?.stack ?? String(error));
} finally {
  for (const w of worlds) await w.close().catch(() => {});
  for (const d of temporary) fs.rmSync(d, { recursive: true, force: true });
  finish();
}
