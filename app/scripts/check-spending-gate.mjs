// The spending limit's gate before a send (src/wallet/spending-gate.ts:
// spendingGateForQuote and confirmSpendingCheck), OFFLINE, by behaviour. The
// real module is compiled from source with the app's TypeScript and run under
// Node, with stand-ins for what it imports from outside the wallet's logic:
//
//  - react-native's Alert: records each alert's title, message, buttons (text,
//    style, and the press handler the check presses) and options (the
//    dismissal handler the check calls);
//  - ./biometric's requireLocalAuth: records the device prompt's text and
//    answers as each row sets it;
//  - ./spending-policy: the real module, except evaluateBeforeSigning, which
//    records what the gate hands it and answers (or throws, or rejects) as
//    each row sets it. spendingInputForQuote and spendingBlockAlertText are
//    the real functions, so the quote's input and the alert's sentences are
//    the app's own. (evaluateBeforeSigning itself, which reads the stored
//    limits, is checked by check-spending-policy.mjs with an in-memory store.)
//  - ../i18n/index: the real module, switched to Spanish by the rows that are
//    about a sentence.
//
// Each row is about what the function resolves to AND about what it showed.
// Mutants are planted in the module's text by this suite (the first
// occurrence of each anchor replaced, a missing anchor refused), and each must
// fail a named row. A control mutant (a comment added) must fail none.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-spending-gate.mjs
//
// No device, no network, no storage.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { check, failed, passed } from './harness.mjs';
import { APP_ROOT } from './source-query.mjs';
import * as I18N from '../src/i18n/index.ts';
import * as POLICY from '../src/wallet/spending-policy.ts';
import { en as EN } from '../src/i18n/en.ts';
import { es as ES } from '../src/i18n/es.ts';

const APP = APP_ROOT;
const GATE_FILE = 'src/wallet/spending-gate.ts';
const VIEWS_FILE = 'src/components/SpendingPolicyViews.tsx';
const GATE_TEXT = readFileSync(join(APP, GATE_FILE), 'utf8');
const VIEWS_TEXT = readFileSync(join(APP, VIEWS_FILE), 'utf8');
const json = (v) =>
  JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x instanceof Uint8Array ? `bytes(${[...x].join(',')})` : typeof x === 'function' ? 'fn' : x));

// The modules the gate imports at run time, each with its stand-in (the type imports are erased).
const STAND_IN_SPECS = ['../i18n/index', './biometric', './spending-policy', 'react-native'];

// ---------------------------------------------------------------------------
// Loading the gate
// ---------------------------------------------------------------------------

function compile(text) {
  const out = ts.transpileModule(text, {
    fileName: GATE_FILE,
    reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const errors = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
  if (errors.length > 0) throw new Error(`${GATE_FILE} does not compile: ${ts.flattenDiagnosticMessageText(errors[0].messageText, ' ')}`);
  return out.outputText;
}

/**
 * A fresh copy of the gate (from `text`) and its world: what the stand-ins
 * recorded (alerts, prompts, evaluations, the modules required) and what they
 * answer (`evaluate` for evaluateBeforeSigning, `auth` for the device prompt).
 */
function loadGate(text = GATE_TEXT) {
  const w = {
    alerts: [],
    prompts: [],
    evaluations: [],
    required: [],
    evaluate: () => Promise.resolve({ status: 'no-policy' }),
    auth: { ok: true, gated: true },
  };
  const modules = {
    'react-native': {
      Alert: {
        alert: (...args) => {
          const [title, message, buttons, options] = args;
          w.alerts.push({ argCount: args.length, title, message, buttons, options });
        },
      },
    },
    './biometric': {
      requireLocalAuth: (...args) => {
        w.prompts.push(args);
        return Promise.resolve(w.auth);
      },
    },
    './spending-policy': {
      ...POLICY,
      // Not async: a row can make it throw at the call or return a rejection.
      evaluateBeforeSigning: (input) => {
        w.evaluations.push(input);
        return w.evaluate(input);
      },
    },
    '../i18n/index': I18N,
  };
  const module = { exports: {} };
  const requireFrom = (spec) => {
    w.required.push(spec);
    const mod = modules[spec];
    if (!mod) throw new Error(`no stand-in for the module ${spec} (required by ${GATE_FILE})`);
    return mod;
  };
  new Function('require', 'module', 'exports', compile(text))(requireFrom, module, module.exports);
  return { gate: module.exports, w };
}

// ---------------------------------------------------------------------------
// Helpers of the rows
// ---------------------------------------------------------------------------

const tick = () => new Promise((resolve) => setImmediate(resolve));
/** How a promise stands after the pending callbacks have run: unsettled, resolved to `value`, or rejected with `error`. */
async function settle(p) {
  let state = { settled: false };
  p.then(
    (value) => {
      state = { settled: true, value };
    },
    (error) => {
      state = { settled: true, error: error instanceof Error ? error.message : String(error) };
    },
  );
  await tick();
  await tick();
  return state;
}
const resolvedTo = (state, value) => state.settled && !('error' in state) && state.value === value;
const buttonsOf = (alert) => (alert.buttons ?? []).map((b) => ({ text: b.text, style: b.style }));
function press(alert, text) {
  const button = (alert.buttons ?? []).find((b) => b.text === text);
  if (!button) throw new Error(`no button "${text}" in ${json(buttonsOf(alert))}`);
  button.onPress();
}
function dismiss(alert) {
  if (!alert.options || typeof alert.options.onDismiss !== 'function') throw new Error('the alert cannot be dismissed');
  alert.options.onDismiss();
}
async function inSpanish(fn) {
  I18N.setActiveLanguage('es');
  try {
    return await fn();
  } finally {
    I18N.setActiveLanguage('en');
  }
}

// The sentences, read from the string tables by key (tx() finds its key by the English text).
const idOf = (english) => {
  const id = I18N.idOfEnglish(english);
  if (!id) throw new Error(`no key for "${english}"`);
  return id;
};
const IDS = { cancel: idOf('Cancel'), ok: idOf('OK'), sendAnyway: idOf('Send anyway'), notSent: idOf('Not sent') };
const S = (table) => ({
  cancel: table[IDS.cancel],
  ok: table[IDS.ok],
  sendAnyway: table[IDS.sendAnyway],
  notSent: table[IDS.notSent],
  blockTitle: table['limits.blockTitle'],
  notSigned: table['spendingSol.notSigned'],
  unreadableTitle: table['limits.unreadable.title'],
  unreadableMessage: table['limits.unreadable.message'],
  checkFailed: (reason) => I18N.fill(table['limits.checkFailed'], { reason }),
  promptOver: table['prompt.spending.over'],
});
const SEN = S(EN);
const SES = S(ES);

// The checks handed to confirmSpendingCheck (the shapes evaluateBeforeSigning returns).
const BLOCK_MESSAGE = 'Over your limit of 0.1 ETH per day: 0.08 ETH already sent, and this send adds 0.05 ETH.';
const blocked = (overrideAllowed) => ({
  status: 'blocked',
  decision: { allowed: false },
  results: [],
  basis: 'quote',
  outflows: [],
  overrideAllowed,
  title: EN['limits.blockTitle'],
  message: BLOCK_MESSAGE,
  note: null,
});
const ALLOWED = { status: 'allowed', decision: { allowed: true }, results: [], basis: 'quote', outflows: [], overrideAllowed: false, title: null, message: null, note: null };
const UNREADABLE = { status: 'unreadable', title: EN['limits.unreadable.title'], message: EN['limits.unreadable.message'] };
const REFUSED_PROMPT = { ok: false, message: 'Authentication was cancelled.' };

// The quotes handed to spendingGateForQuote.
const CHAIN = 'eip155:11155111';
const OWNER = '0x1111111111111111111111111111111111111111';
const FROM = '0x2222222222222222222222222222222222222222';
const TO = '0x3333333333333333333333333333333333333333';
const SMART = '0x4444444444444444444444444444444444444444';
const CONTRACT = '0x5555555555555555555555555555555555555555';
const URL = 'https://rpc.example.invalid';
const DATA = new Uint8Array([0xa9, 0x05, 0x9c, 0xbb]);
const evmQuote = (extra = {}) => ({ kind: 'evm', chainId: 11155111, to: TO, amount: 5n, fee: 7n, ...extra });
const aaQuote = (extra = {}) => ({ kind: 'aa', sender: SMART, calls: [{ to: TO, value: 3n, data: DATA }], sponsored: false, fee: 9n, ...extra });
const erc20Quote = () => ({ kind: 'erc20', contract: CONTRACT, data: DATA, fee: 11n });
const gateArgs = (extra = {}) => ({ chain: CHAIN, owner: OWNER, from: FROM, quote: evmQuote(), url: URL, ...extra });
// What the real spendingInputForQuote throws for a quote that is not one (the reason the alert must carry).
const NULL_QUOTE_REASON = (() => {
  try {
    POLICY.spendingInputForQuote(null, FROM);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  throw new Error('spendingInputForQuote(null) did not throw');
})();

// ---------------------------------------------------------------------------
// The rows: each takes a fresh gate and returns [holds, detail]
// ---------------------------------------------------------------------------

const ROWS = new Map();
const row = (name, run) => {
  if (ROWS.has(name)) throw new Error(`two rows named "${name}"`);
  ROWS.set(name, run);
};
const nothingShown = (w) => w.alerts.length === 0 && w.prompts.length === 0;

// -- confirmSpendingCheck ----------------------------------------------------
const R = {
  noPolicy: "confirmSpendingCheck: 'no-policy' resolves true, with no alert and no device prompt",
  allowed: "confirmSpendingCheck: 'allowed' resolves true, with no alert and no device prompt",
  unreadable: "confirmSpendingCheck: 'unreadable' shows the check's own title and message (no buttons) and resolves false",
  unreadableEs: "confirmSpendingCheck, in Spanish: 'unreadable' shows the title and message in Spanish",
  blockOk: 'confirmSpendingCheck, over a limit without override: one button (OK, cancel style), no "Send anyway", spendingBlockAlertText\'s title and message ("Nothing was signed." added); waits; OK resolves false',
  blockDismiss: 'confirmSpendingCheck, over a limit without override: the alert can be dismissed, and a dismissal resolves false',
  blockEs: 'confirmSpendingCheck, in Spanish, over a limit without override: the OK button and the closing sentence in Spanish',
  overrideButtons: 'confirmSpendingCheck, over a limit with override: Cancel (cancel style) and "Send anyway" (destructive), the message without "Nothing was signed."; waits; Cancel resolves false',
  overrideDismiss: 'confirmSpendingCheck, over a limit with override: a dismissal resolves false',
  overrideSend: 'confirmSpendingCheck, over a limit with override, authenticateOverride off (left out, or false): "Send anyway" resolves true with NO device prompt',
  overrideAuthOk: 'confirmSpendingCheck, authenticateOverride on: "Send anyway" asks the device prompt with t(\'prompt.spending.over\') (and nothing else), waits for it; an accepted prompt resolves true with no further alert',
  overrideAuthRefused: 'confirmSpendingCheck, authenticateOverride on: a refused device prompt shows "Not sent" with the prompt\'s message (no buttons) and resolves false',
  overrideEs: 'confirmSpendingCheck, in Spanish, with override and authenticateOverride on: Cancel, "Send anyway", the device prompt and "Not sent" in Spanish',
  once: 'confirmSpendingCheck: the answer is given once: after a dismissal, a press of "Send anyway" (authenticateOverride off) or of Cancel changes nothing that is observable',
  onceAuth: 'confirmSpendingCheck: after a dismissal, a press of "Send anyway" with authenticateOverride on leaves the answer false, but the device prompt is still asked (today\'s behaviour; see the header of this row in the suite)',
};

row(R.noPolicy, async ({ gate, w }) => {
  const s = await settle(gate.confirmSpendingCheck({ status: 'no-policy' }));
  return [resolvedTo(s, true) && nothingShown(w), json({ s, alerts: w.alerts, prompts: w.prompts })];
});
row(R.allowed, async ({ gate, w }) => {
  const s = await settle(gate.confirmSpendingCheck(ALLOWED, { authenticateOverride: true }));
  return [resolvedTo(s, true) && nothingShown(w), json({ s, alerts: w.alerts, prompts: w.prompts })];
});
row(R.unreadable, async ({ gate, w }) => {
  const s = await settle(gate.confirmSpendingCheck(UNREADABLE));
  const a = w.alerts[0];
  return [
    resolvedTo(s, false) && w.alerts.length === 1 && a.argCount === 2 && a.title === SEN.unreadableTitle && a.message === SEN.unreadableMessage && w.prompts.length === 0,
    json({ s, alerts: w.alerts }),
  ];
});
row(R.unreadableEs, async ({ gate, w }) =>
  inSpanish(async () => {
    const s = await settle(gate.confirmSpendingCheck(UNREADABLE));
    const a = w.alerts[0];
    return [
      SES.unreadableTitle !== SEN.unreadableTitle && resolvedTo(s, false) && w.alerts.length === 1 && a.title === SES.unreadableTitle && a.message === SES.unreadableMessage,
      json({ s, alerts: w.alerts }),
    ];
  }),
);
row(R.blockOk, async ({ gate, w }) => {
  const check = blocked(false);
  const p = gate.confirmSpendingCheck(check, { authenticateOverride: true });
  const before = await settle(p);
  const a = w.alerts[0];
  const expected = POLICY.spendingBlockAlertText(check);
  const shown =
    w.alerts.length === 1 &&
    a.title === expected.title &&
    a.message === expected.message &&
    a.title === SEN.blockTitle &&
    a.message === `${BLOCK_MESSAGE}\n\n${SEN.notSigned}` &&
    json(buttonsOf(a)) === json([{ text: SEN.ok, style: 'cancel' }]) &&
    a.options?.cancelable === true;
  press(a, SEN.ok);
  const after = await settle(p);
  return [!before.settled && shown && resolvedTo(after, false) && w.prompts.length === 0 && w.alerts.length === 1, json({ before, after, alerts: w.alerts })];
});
row(R.blockDismiss, async ({ gate, w }) => {
  const p = gate.confirmSpendingCheck(blocked(false));
  const before = await settle(p);
  dismiss(w.alerts[0]);
  const after = await settle(p);
  return [!before.settled && resolvedTo(after, false) && w.alerts.length === 1 && w.prompts.length === 0, json({ before, after, alerts: w.alerts })];
});
row(R.blockEs, async ({ gate, w }) =>
  inSpanish(async () => {
    const check = blocked(false);
    const p = gate.confirmSpendingCheck(check);
    await settle(p);
    const a = w.alerts[0];
    const shown =
      SES.ok !== undefined &&
      SES.notSigned !== SEN.notSigned &&
      a.title === SES.blockTitle &&
      a.message === `${BLOCK_MESSAGE}\n\n${SES.notSigned}` &&
      json(buttonsOf(a)) === json([{ text: SES.ok, style: 'cancel' }]);
    press(a, SES.ok);
    return [shown && resolvedTo(await settle(p), false), json({ alerts: w.alerts })];
  }),
);
row(R.overrideButtons, async ({ gate, w }) => {
  const check = blocked(true);
  const p = gate.confirmSpendingCheck(check);
  const before = await settle(p);
  const a = w.alerts[0];
  const expected = POLICY.spendingBlockAlertText(check);
  const shown =
    w.alerts.length === 1 &&
    a.title === expected.title &&
    a.message === expected.message &&
    a.message === BLOCK_MESSAGE &&
    json(buttonsOf(a)) === json([{ text: SEN.cancel, style: 'cancel' }, { text: SEN.sendAnyway, style: 'destructive' }]) &&
    a.options?.cancelable === true;
  press(a, SEN.cancel);
  const after = await settle(p);
  return [!before.settled && shown && resolvedTo(after, false) && w.prompts.length === 0 && w.alerts.length === 1, json({ before, after, alerts: w.alerts })];
});
row(R.overrideDismiss, async ({ gate, w }) => {
  const p = gate.confirmSpendingCheck(blocked(true), { authenticateOverride: true });
  dismiss(w.alerts[0]);
  const after = await settle(p);
  return [resolvedTo(after, false) && w.alerts.length === 1 && w.prompts.length === 0, json({ after, alerts: w.alerts })];
});
row(R.overrideSend, async ({ gate, w }) => {
  const results = [];
  for (const options of [undefined, {}, { authenticateOverride: false }]) {
    const p = options === undefined ? gate.confirmSpendingCheck(blocked(true)) : gate.confirmSpendingCheck(blocked(true), options);
    press(w.alerts.at(-1), SEN.sendAnyway);
    results.push(await settle(p));
  }
  return [results.every((s) => resolvedTo(s, true)) && w.prompts.length === 0 && w.alerts.length === 3, json({ results, prompts: w.prompts })];
});
row(R.overrideAuthOk, async ({ gate, w }) => {
  let answer;
  const pending = new Promise((resolve) => {
    answer = resolve;
  });
  w.auth = pending;
  const p = gate.confirmSpendingCheck(blocked(true), { authenticateOverride: true });
  press(w.alerts[0], SEN.sendAnyway);
  const waiting = await settle(p);
  answer({ ok: true, gated: true });
  const after = await settle(p);
  return [
    !waiting.settled && resolvedTo(after, true) && json(w.prompts) === json([[SEN.promptOver]]) && w.alerts.length === 1,
    json({ waiting, after, prompts: w.prompts, alerts: w.alerts }),
  ];
});
row(R.overrideAuthRefused, async ({ gate, w }) => {
  w.auth = REFUSED_PROMPT;
  const p = gate.confirmSpendingCheck(blocked(true), { authenticateOverride: true });
  press(w.alerts[0], SEN.sendAnyway);
  const after = await settle(p);
  const a = w.alerts[1];
  return [
    resolvedTo(after, false) && json(w.prompts) === json([[SEN.promptOver]]) && w.alerts.length === 2 && a.argCount === 2 && a.title === SEN.notSent && a.message === REFUSED_PROMPT.message,
    json({ after, prompts: w.prompts, alerts: w.alerts }),
  ];
});
row(R.overrideEs, async ({ gate, w }) =>
  inSpanish(async () => {
    w.auth = REFUSED_PROMPT;
    const p = gate.confirmSpendingCheck(blocked(true), { authenticateOverride: true });
    await settle(p);
    const a = w.alerts[0];
    const buttons = json(buttonsOf(a)) === json([{ text: SES.cancel, style: 'cancel' }, { text: SES.sendAnyway, style: 'destructive' }]);
    press(a, SES.sendAnyway);
    const after = await settle(p);
    return [
      SES.sendAnyway !== SEN.sendAnyway && SES.notSent !== SEN.notSent && SES.promptOver !== SEN.promptOver &&
        buttons && resolvedTo(after, false) && json(w.prompts) === json([[SES.promptOver]]) && w.alerts[1]?.title === SES.notSent,
      json({ after, prompts: w.prompts, alerts: w.alerts }),
    ];
  }),
);
row(R.once, async ({ gate, w }) => {
  const p = gate.confirmSpendingCheck(blocked(true));
  const a = w.alerts[0];
  dismiss(a);
  const first = await settle(p);
  press(a, SEN.sendAnyway);
  press(a, SEN.cancel);
  dismiss(a);
  const later = await settle(p);
  return [resolvedTo(first, false) && resolvedTo(later, false) && w.alerts.length === 1 && w.prompts.length === 0, json({ first, later, alerts: w.alerts, prompts: w.prompts })];
});
// A finding, held as it is today: the promise keeps its first answer, but the
// handler of "Send anyway" still runs after a dismissal, so with
// authenticateOverride on the device prompt is asked (and a refusal would show
// "Not sent"). React Native draws no buttons after an alert is dismissed, so
// no press can follow a dismissal on a device; the row holds the code's
// behaviour so that a change to it is seen.
row(R.onceAuth, async ({ gate, w }) => {
  const p = gate.confirmSpendingCheck(blocked(true), { authenticateOverride: true });
  const a = w.alerts[0];
  dismiss(a);
  const first = await settle(p);
  press(a, SEN.sendAnyway);
  const later = await settle(p);
  return [resolvedTo(first, false) && resolvedTo(later, false) && json(w.prompts) === json([[SEN.promptOver]]) && w.alerts.length === 1, json({ first, later, prompts: w.prompts })];
});

// -- spendingGateForQuote ----------------------------------------------------
const G = {
  evm: 'spendingGateForQuote, an EOA quote: evaluateBeforeSigning gets the scope (chain, owner), the quote\'s sender `from` as spender, one call (to, amount), the fee and the url; no quoteOutflows key; no policy resolves true with nothing shown',
  evmData: 'spendingGateForQuote, an EOA quote with calldata: the call carries the same bytes',
  aa: 'spendingGateForQuote, a smart-account quote: `from` ignored, the smart account is the spender, its calls handed on as they are, its fee; sponsored: fee 0',
  erc20: 'spendingGateForQuote, a token quote: `from` is the spender, one call of value 0 to the contract with the transfer calldata, the fee',
  urlNull: 'spendingGateForQuote: a url of null is handed on as null',
  outflows: 'spendingGateForQuote: quoteOutflows handed on (the same list) only when given',
  handOn: 'spendingGateForQuote: the check is handed to confirmSpendingCheck: over a limit with override, "Send anyway" asks the device prompt only when authenticateOverride is exactly true (left out, false or 1: no prompt)',
  unreadable: "spendingGateForQuote: an 'unreadable' answer shows the check's own alert and resolves false",
  inputThrows: "spendingGateForQuote: spendingInputForQuote throwing (no quote) shows limits.unreadable.title with limits.checkFailed carrying the Error's message, asks nothing more and resolves false",
  evalThrows: 'spendingGateForQuote: evaluateBeforeSigning throwing an Error shows limits.unreadable.title with limits.checkFailed carrying its message and resolves false',
  evalRejects: 'spendingGateForQuote: evaluateBeforeSigning rejecting with an Error: the same alert, and false',
  nonError: 'spendingGateForQuote: a thrown value that is not an Error is carried as a string (a string thrown, and an object rejected)',
  catchEs: 'spendingGateForQuote, in Spanish: the failed check\'s title and sentence in Spanish',
};
const evaluatedInput = (w) => w.evaluations[0];

row(G.evm, async ({ gate, w }) => {
  const s = await settle(gate.spendingGateForQuote(gateArgs()));
  const input = evaluatedInput(w);
  const expected = { scope: { chain: CHAIN, owner: OWNER }, spender: FROM, calls: [{ to: TO, value: 5n }], fee: 7n, url: URL };
  return [
    resolvedTo(s, true) && nothingShown(w) && w.evaluations.length === 1 && json(input) === json(expected) && !('quoteOutflows' in input) && !('data' in input.calls[0]),
    json({ s, input }),
  ];
});
row(G.evmData, async ({ gate, w }) => {
  await settle(gate.spendingGateForQuote(gateArgs({ quote: evmQuote({ data: DATA }) })));
  const input = evaluatedInput(w);
  return [input?.calls.length === 1 && input.calls[0].data === DATA && input.calls[0].to === TO && input.calls[0].value === 5n, json(input)];
});
row(G.aa, async ({ gate, w }) => {
  const quote = aaQuote();
  await settle(gate.spendingGateForQuote(gateArgs({ quote })));
  await settle(gate.spendingGateForQuote(gateArgs({ quote: aaQuote({ sponsored: true }) })));
  const [plain, sponsored] = w.evaluations;
  return [
    plain?.spender === SMART && plain.calls === quote.calls && plain.fee === 9n && json(plain.scope) === json({ chain: CHAIN, owner: OWNER }) && sponsored?.spender === SMART && sponsored.fee === 0n,
    json(w.evaluations),
  ];
});
row(G.erc20, async ({ gate, w }) => {
  await settle(gate.spendingGateForQuote(gateArgs({ quote: erc20Quote() })));
  const input = evaluatedInput(w);
  return [input?.spender === FROM && input.calls.length === 1 && input.calls[0].to === CONTRACT && input.calls[0].value === 0n && input.calls[0].data === DATA && input.fee === 11n, json(input)];
});
row(G.urlNull, async ({ gate, w }) => {
  await settle(gate.spendingGateForQuote(gateArgs({ url: null })));
  const input = evaluatedInput(w);
  return ['url' in input && input.url === null, json(input)];
});
row(G.outflows, async ({ gate, w }) => {
  const outflows = [{ token: POLICY.NATIVE_TOKEN, amount: 100n }];
  await settle(gate.spendingGateForQuote(gateArgs({ quoteOutflows: outflows })));
  await settle(gate.spendingGateForQuote(gateArgs()));
  const [given, left] = w.evaluations;
  return [given?.quoteOutflows === outflows && left !== undefined && !('quoteOutflows' in left), json(w.evaluations)];
});
row(G.handOn, async ({ gate, w }) => {
  w.evaluate = () => Promise.resolve(blocked(true));
  const asked = [];
  for (const authenticateOverride of [true, undefined, false, 1]) {
    const before = w.prompts.length;
    const args = authenticateOverride === undefined ? gateArgs() : gateArgs({ authenticateOverride });
    const p = gate.spendingGateForQuote(args);
    await settle(p);
    press(w.alerts.at(-1), SEN.sendAnyway);
    const s = await settle(p);
    asked.push({ authenticateOverride: String(authenticateOverride), prompted: w.prompts.length - before, s });
  }
  return [json(asked.map((a) => a.prompted)) === json([1, 0, 0, 0]) && asked.every((a) => resolvedTo(a.s, true)), json(asked)];
});
row(G.unreadable, async ({ gate, w }) => {
  w.evaluate = () => Promise.resolve(UNREADABLE);
  const s = await settle(gate.spendingGateForQuote(gateArgs()));
  const a = w.alerts[0];
  return [resolvedTo(s, false) && w.alerts.length === 1 && a.title === SEN.unreadableTitle && a.message === SEN.unreadableMessage, json({ s, alerts: w.alerts })];
});
const failedCheckShown = (w, strings, reason) =>
  w.alerts.length === 1 && w.alerts[0].argCount === 2 && w.alerts[0].title === strings.unreadableTitle && w.alerts[0].message === strings.checkFailed(reason) && w.prompts.length === 0;
row(G.inputThrows, async ({ gate, w }) => {
  const s = await settle(gate.spendingGateForQuote(gateArgs({ quote: null })));
  return [resolvedTo(s, false) && w.evaluations.length === 0 && failedCheckShown(w, SEN, NULL_QUOTE_REASON), json({ s, reason: NULL_QUOTE_REASON, alerts: w.alerts })];
});
row(G.evalThrows, async ({ gate, w }) => {
  w.evaluate = () => {
    throw new Error('store busy');
  };
  const s = await settle(gate.spendingGateForQuote(gateArgs()));
  return [resolvedTo(s, false) && failedCheckShown(w, SEN, 'store busy'), json({ s, alerts: w.alerts })];
});
row(G.evalRejects, async ({ gate, w }) => {
  w.evaluate = () => Promise.reject(new Error('disk full'));
  const s = await settle(gate.spendingGateForQuote(gateArgs()));
  return [resolvedTo(s, false) && failedCheckShown(w, SEN, 'disk full'), json({ s, alerts: w.alerts })];
});
row(G.nonError, async ({ gate, w }) => {
  w.evaluate = () => {
    throw 'locked';
  };
  const first = await settle(gate.spendingGateForQuote(gateArgs()));
  const thrown = failedCheckShown(w, SEN, 'locked');
  w.alerts.length = 0;
  w.evaluate = () => Promise.reject({ code: 5 });
  const second = await settle(gate.spendingGateForQuote(gateArgs()));
  return [resolvedTo(first, false) && thrown && resolvedTo(second, false) && failedCheckShown(w, SEN, '[object Object]'), json({ first, second, alerts: w.alerts })];
});
row(G.catchEs, async ({ gate, w }) =>
  inSpanish(async () => {
    w.evaluate = () => Promise.reject(new Error('disk full'));
    const s = await settle(gate.spendingGateForQuote(gateArgs()));
    return [SES.unreadableTitle !== SEN.unreadableTitle && resolvedTo(s, false) && failedCheckShown(w, SES, 'disk full'), json({ s, alerts: w.alerts })];
  }),
);

/** Runs one row on a fresh copy of the gate made from `text`; a throw is a failure of the row. */
async function runRow(name, text = GATE_TEXT) {
  try {
    I18N.setActiveLanguage('en');
    return await ROWS.get(name)(loadGate(text));
  } catch (e) {
    return [false, `threw: ${e instanceof Error ? e.message : String(e)}`];
  }
}

// ---------------------------------------------------------------------------
console.log('check-spending-gate: the module and its stand-ins');
// ---------------------------------------------------------------------------
{
  const { gate, w } = loadGate();
  const exported = Object.keys(gate).filter((k) => k !== '__esModule').sort();
  check(
    'spending-gate.ts compiles, exports exactly confirmSpendingCheck and spendingGateForQuote, and loads at run time only react-native, ./biometric, ./spending-policy and ../i18n/index',
    json(exported) === json(['confirmSpendingCheck', 'spendingGateForQuote']) && json([...new Set(w.required)].sort()) === json(STAND_IN_SPECS),
    json({ exported, required: w.required }),
  );
  check(
    'the sentences the rows read are in both tables, and the four button and alert words have their own keys',
    [SEN, SES].every((s) => [s.cancel, s.ok, s.sendAnyway, s.notSent, s.blockTitle, s.notSigned, s.unreadableTitle, s.unreadableMessage, s.promptOver].every((v) => typeof v === 'string' && v !== '')),
    json({ IDS, SEN, SES }),
  );
}

// ---------------------------------------------------------------------------
console.log('\ncheck-spending-gate: confirmSpendingCheck');
// ---------------------------------------------------------------------------
for (const name of Object.values(R)) {
  const [holds, detail] = await runRow(name);
  check(name, holds, detail);
}

// ---------------------------------------------------------------------------
console.log('\ncheck-spending-gate: spendingGateForQuote');
// ---------------------------------------------------------------------------
for (const name of Object.values(G)) {
  const [holds, detail] = await runRow(name);
  check(name, holds, detail);
}

// ---------------------------------------------------------------------------
console.log('\ncheck-spending-gate: the re-export from SpendingPolicyViews.tsx');
// ---------------------------------------------------------------------------
const reexportHolds = (text) => {
  const lines = [...text.matchAll(/^export \{([^}]*)\} from '\.\.\/wallet\/spending-gate';$/gm)];
  const names = lines.flatMap((m) => m[1].split(',').map((n) => n.trim())).sort();
  const declared = /\b(function|const|let|var)\s+(spendingGateForQuote|confirmSpendingCheck)\b/.test(text);
  return [lines.length === 1 && json(names) === json(['confirmSpendingCheck', 'spendingGateForQuote']) && !declared, json({ names, declared })];
};
const REEXPORT_ROW = "SpendingPolicyViews.tsx re-exports the two functions from '../wallet/spending-gate' under their own names, in one line, and declares neither itself (so the screens importing them from there get the same functions)";
{
  const [holds, detail] = reexportHolds(VIEWS_TEXT);
  check(REEXPORT_ROW, holds, detail);
  const mutated = VIEWS_TEXT.replace(
    "export { confirmSpendingCheck, spendingGateForQuote } from '../wallet/spending-gate';",
    "export { confirmSpendingCheck } from '../wallet/spending-gate';\nexport function spendingGateForQuote() {\n  return Promise.resolve(true);\n}",
  );
  check(`mutant caught: SpendingPolicyViews.tsx declaring a spendingGateForQuote of its own (row "${REEXPORT_ROW}")`, mutated !== VIEWS_TEXT && !reexportHolds(mutated)[0]);
}

// ---------------------------------------------------------------------------
console.log('\ncheck-spending-gate: mutants of the gate, each failing a named row');
// ---------------------------------------------------------------------------
function plant(pairs) {
  let text = GATE_TEXT;
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`mutation anchor not found in ${GATE_FILE}: ${from}`);
    text = text.replace(from, to);
  }
  return text;
}
async function mutant(what, pairs, rowName) {
  if (!ROWS.has(rowName)) throw new Error(`no row named "${rowName}"`);
  let caught = false;
  let why = '';
  try {
    const [holds, detail] = await runRow(rowName, plant(pairs));
    caught = !holds;
    why = caught ? '' : `the row still holds: ${detail}`;
  } catch (e) {
    why = `could not plant: ${e instanceof Error ? e.message : String(e)}`;
  }
  check(`mutant caught: ${what} (row "${rowName}")`, caught, why);
}

{
  // The control: a comment added must fail no row.
  const control = plant([['export async function spendingGateForQuote(', '// A comment of the control mutant.\nexport async function spendingGateForQuote(']]);
  const failing = [];
  for (const name of ROWS.keys()) {
    const [holds] = await runRow(name, control);
    if (!holds) failing.push(name);
  }
  check('control: a comment added to the module fails no row', control !== GATE_TEXT && failing.length === 0, json(failing));
}

for (const [what, pairs, rowName] of [
  // The four of the review.
  ["the unreadable check resolving true", [['    Alert.alert(localize(check.title), localize(check.message));\n    return Promise.resolve(false);', '    Alert.alert(localize(check.title), localize(check.message));\n    return Promise.resolve(true);']], R.unreadable],
  ['the failed check (the catch) resolving true', [['    return false;\n  }\n  return confirmSpendingCheck(', '    return true;\n  }\n  return confirmSpendingCheck(']], G.evalThrows],
  ['"Send anyway" offered always', [['    if (check.overrideAllowed) {\n      buttons.push({', '    if (true) {\n      buttons.push({']], R.blockOk],
  ['a dismissal resolving true', [['onDismiss: () => resolve(false)', 'onDismiss: () => resolve(true)']], R.blockDismiss],
  // The others asked for.
  ['the cancel button resolving true', [["style: 'cancel', onPress: () => resolve(false)", "style: 'cancel', onPress: () => resolve(true)"]], R.overrideButtons],
  ['the override not asking the device when authenticateOverride is on', [['if (!options.authenticateOverride) {', 'if (true) {']], R.overrideAuthOk],
  ['a refused device prompt resolving true', [['resolve(auth.ok);', 'resolve(true);']], R.overrideAuthRefused],
  ["'allowed' showing an alert", [["if (check.status === 'no-policy' || check.status === 'allowed') return Promise.resolve(true);", "if (check.status === 'no-policy') return Promise.resolve(true);"]], R.allowed],
  ['the catch dropped (the throw escaping)', [['  } catch (e) {\n', '  } catch (e) {\n    throw e;\n']], G.evalRejects],
  // Further mutants of this suite.
  ['the throw of spendingInputForQuote escaping', [['  } catch (e) {\n', '  } catch (e) {\n    throw e;\n']], G.inputThrows],
  ['the failed check\'s reason always String(e) (an Error shown as "Error: …")', [['e instanceof Error ? e.message : String(e)', 'String(e)']], G.evalThrows],
  ['the failed check shown with the unreadable message instead of the reason', [["t('limits.checkFailed', { reason: e instanceof Error ? e.message : String(e) })", "t('limits.unreadable.message')"]], G.inputThrows],
  ['the scope\'s owner taken from `from`', [['scope: { chain: args.chain, owner: args.owner }', 'scope: { chain: args.chain, owner: args.from }']], G.evm],
  ['the url dropped', [['      url: args.url,\n', '      url: null,\n']], G.evm],
  ['quoteOutflows always handed on', [['...(args.quoteOutflows ? { quoteOutflows: args.quoteOutflows } : {}),', 'quoteOutflows: args.quoteOutflows,']], G.outflows],
  ['quoteOutflows never handed on', [['...(args.quoteOutflows ? { quoteOutflows: args.quoteOutflows } : {}),', '']], G.outflows],
  ['authenticateOverride taken as on unless false', [['authenticateOverride: args.authenticateOverride === true', 'authenticateOverride: args.authenticateOverride !== false']], G.handOn],
  ['authenticateOverride never handed on', [['authenticateOverride: args.authenticateOverride === true', 'authenticateOverride: false']], G.handOn],
  ['"Not sent" not shown on a refused device prompt', [["if (!auth.ok) Alert.alert(tx('Not sent'), auth.message);", '']], R.overrideAuthRefused],
  ['the device prompt asked with another sentence', [["requireLocalAuth(t('prompt.spending.over'))", "requireLocalAuth(t('prompt.spending.loosen'))"]], R.overrideAuthOk],
  ['the over-limit alert not cancelable', [['cancelable: true,', 'cancelable: false,']], R.blockOk],
  ['the over-limit alert without "Nothing was signed." (the check\'s own message)', [['Alert.alert(alert.title, alert.message, buttons, {', 'Alert.alert(alert.title, check.message ?? \'\', buttons, {']], R.blockOk],
  ['the buttons\' words not translated (English in Spanish)', [["text: check.overrideAllowed ? tx('Cancel') : tx('OK')", "text: check.overrideAllowed ? 'Cancel' : 'OK'"]], R.blockEs],
  ['the unreadable check\'s title not localized', [['Alert.alert(localize(check.title), localize(check.message));', 'Alert.alert(check.title, localize(check.message));']], R.unreadableEs],
  ['the answer given before the person answers (no at once)',[['    Alert.alert(alert.title, alert.message, buttons, {', '    resolve(false);\n    Alert.alert(alert.title, alert.message, buttons, {']], R.overrideSend],
  ['a press after a dismissal asking nothing (the handler guarded)', [['        onPress: () => {\n          if (!options.authenticateOverride) {', '        onPress: () => {\n          if (settled) return;\n          if (!options.authenticateOverride) {'], ['    const alert = spendingBlockAlertText(check);', '    let settled = false;\n    const alert = spendingBlockAlertText(check);'], ['onDismiss: () => resolve(false)', 'onDismiss: () => {\n        settled = true;\n        resolve(false);\n      }']], R.onceAuth],
]) {
  await mutant(what, pairs, rowName);
}

console.log(`\ncheck-spending-gate: ${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
