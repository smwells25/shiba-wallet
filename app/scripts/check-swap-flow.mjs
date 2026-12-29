// Entirely OFFLINE: the Swap screen's flow, held to a record of what the screen
// did before its flow was separated from its layout.
//
// The screen signs and sends three kinds of transaction: the approval of an
// allowance, the swap from a regular account, and the swap as one
// smart-account operation. Each is guarded by a sequence of checks that must
// come before the device prompt and the signature. The flow (the phase type,
// the transitions and each step that has an effect) lives in
// src/screens/swap/swap-flow.ts, plain TypeScript that receives every effect
// it uses; src/screens/swap/useSwapFlow.ts binds it to React state and
// supplies the real effects; src/screens/SwapScreen.tsx lays the views out.
//
//   0. The rules of the helper's stand-in React and loader, on which the
//      record rests (flow-trace-probe.mjs: a small made-up screen run through
//      flow-trace.mjs). When one does not hold, the rest of this suite is not
//      run: a record compared through a broken stand-in shows nothing, and
//      may not end.
//   1. The record (fixtures/swap-trace-before.json): the screen run under Node
//      by swap-trace.mjs (Swap's table on flow-trace.mjs; see the headers of
//      both), scenario by scenario, from the tree
//      before the flow was separated. Every scenario of the current tree must
//      give the same trace: every call of the wallet, the network, the device
//      prompt, the signature, the alerts and the clock, in order and with its
//      arguments; every state set, in order and with its value; the view the
//      person lands on after each step; the renders each step took.
//   2. The helper's own rules (its React stand-in, its refusal of an import
//      it has no stand-in for), and mutants of the screen's files caught by the
//      record.
//   3. Each step function of swap-flow.ts run with recording fakes: its gates
//      in the order the old handler had them, the signature last, and nothing
//      signed or sent when a gate refuses; with planted mutants of
//      swap-flow.ts, each caught by a named line.
//   4. swap-flow.ts loads nothing and reaches nothing of React Native,
//      AsyncStorage, the key vault, the device prompt or the signer, with
//      mutants.
//
// A mutant that cannot be built is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-swap-flow.mjs
//
// The record was taken from the tree before the flow was separated with
//
//   node scripts/check-swap-flow.mjs --record
//
// which refuses a tree that has src/screens/swap/swap-flow.ts. It is not
// brought up to date from a later tree: a change of what the screen does is
// a change of the record, made and reviewed on its own.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { APP_ROOT, appSource, blindSpotList, reachCheckRows } from './source-query.mjs';
import { WALLET_PROVIDER_FILES } from './wallet-provider-source.mjs';
import * as FLOW_TRACE from './flow-trace.mjs';
import { probeRows } from './flow-trace-probe.mjs';
import { runScenario, scenarios, screenFilesLoaded, textOf } from './swap-trace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'swap-trace-before.json');
const FLOW_FILE = 'src/screens/swap/swap-flow.ts';
const HOOK_FILE = 'src/screens/swap/useSwapFlow.ts';
const SCREEN_FILE = 'src/screens/SwapScreen.tsx';
const readApp = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');
const json = (v) => JSON.stringify(v);

/** The traces of every scenario of a tree (with `overlay` texts in place of files). */
async function tracesOf(overlay = null) {
  const out = {};
  for (const [name, scenario] of Object.entries(scenarios())) out[name] = await runScenario(scenario, { overlay });
  return out;
}

/** The first difference between two traces, as text; '' when they are the same. */
function firstDifference(want, got) {
  const n = Math.max(want.length, got.length);
  for (let i = 0; i < n; i += 1) {
    if (json(want[i]) !== json(got[i])) return `event ${i}: recorded ${json(want[i]) ?? '(none)'}, now ${json(got[i]) ?? '(none)'}`;
  }
  return '';
}

// The one scenario whose recorded trace holds an unhandled rejection: the old
// approval let a throwing device prompt escape its handler (`void onApprove()`).
const EXPECTED_UNHANDLED = new Set(['approve: the prompt throws']);

if (process.argv.includes('--record')) {
  if (existsSync(join(APP_ROOT, FLOW_FILE))) {
    console.error(`refused: this tree has ${FLOW_FILE}; the record is taken only from the tree before the flow was separated`);
    process.exit(1);
  }
  const traces = await tracesOf();
  const broken = Object.entries(traces).filter(([name, t]) => t.some((e) => e[0] === 'error' || (e[0] === 'unhandled rejection' && !EXPECTED_UNHANDLED.has(name))));
  if (broken.length > 0) {
    console.error(`refused: ${broken.length} scenario(s) could not be run: ${broken.map(([name, t]) => `${name}: ${json(t.at(-1))}`).join('; ')}`);
    process.exit(1);
  }
  // One event per line, so a difference reads as a line of a diff.
  const body = Object.entries(traces).map(([name, t]) => `  ${json(name)}: [\n${t.map((e) => `   ${json(e)}`).join(',\n')}\n  ]`).join(',\n');
  writeFileSync(FIXTURE_FILE, `{\n "scenarios": {\n${body}\n }\n}\n`);
  console.log(`recorded ${Object.keys(traces).length} scenarios to ${FIXTURE_FILE}`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// 0. The rules of the helper
// ---------------------------------------------------------------------------

console.log("check-swap-flow: 0. the rules of the helper's stand-in React and loader, on which the record rests");
const RULES = await probeRows(FLOW_TRACE);
for (const [name, ok, detail] of RULES) check(`the helper's rule: ${name}`, ok, detail);
if (RULES.some(([, ok]) => !ok)) {
  check('the record is compared only through a helper that keeps the rules above', false, 'the rest of this suite was not run');
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 1. The record
// ---------------------------------------------------------------------------

console.log('\ncheck-swap-flow: 1. every scenario as recorded before the flow was separated');
const RECORD = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')).scenarios;
const NOW = await tracesOf();
check('the record and the scenarios name the same scenarios', json(Object.keys(RECORD)) === json(Object.keys(NOW)),
  `record ${Object.keys(RECORD).length}, scenarios ${Object.keys(NOW).length}`);
for (const [name, want] of Object.entries(RECORD)) {
  const got = NOW[name] ?? [];
  check(`as recorded: ${name}`, firstDifference(want, got) === '', firstDifference(want, got));
}

// ---------------------------------------------------------------------------
// 2. The helper's own rules, and mutants of the screen's files
// ---------------------------------------------------------------------------

console.log("\ncheck-swap-flow: 2. the helper's rules; mutants of the screen's files caught by the record");

/** The scenarios of `names` run with `overlay`, as "name: first difference" for each that differs from the record. */
async function differing(overlay, names) {
  const all = scenarios();
  const out = [];
  for (const name of names) {
    if (!all[name] || !RECORD[name]) throw new Error(`no scenario named ${name}`);
    const d = firstDifference(RECORD[name], await runScenario(all[name], { overlay }));
    if (d) out.push(`${name}: ${d}`);
  }
  return out;
}

/**
 * `text` with each [from, to] applied in order; null (with the reason) when an
 * anchor is not found exactly once in the text it is applied to, so a mutant
 * never lands on another place than the one it names.
 */
function applyPairs(rel, text, pairs) {
  let out = text;
  for (const [from, to] of pairs) {
    const n = out.split(from).length - 1;
    if (n !== 1) return { text: null, why: `mutant not built: anchor found ${n} times in ${rel}: ${from.slice(0, 100)}` };
    out = out.replace(from, () => to);
  }
  return { text: out, why: '' };
}

/**
 * A mutant of one of the screen's files, caught when a scenario of `names`
 * differs from the record. A mutant that does not load is not a catch: its
 * trace is a load error, which fails this line.
 */
async function screenMutant(what, rel, pairs, names) {
  const name = `MUTANT (${what}) is caught by the record`;
  const { text, why } = applyPairs(rel, readApp(rel), pairs);
  if (text === null) {
    check(name, false, why);
    return;
  }
  let diffs;
  try {
    diffs = await differing({ [rel]: text }, names);
  } catch (e) {
    check(name, false, `threw: ${e.message}`);
    return;
  }
  const loadError = diffs.find((d) => d.includes('["error","load:'));
  check(name, diffs.length > 0 && !loadError, loadError ? `the mutant did not load: ${loadError}` : diffs[0] ?? 'every scenario named ran as recorded');
}

check("the helper compiles the screen's own files and no other: the screen, its hook and its flow",
  json(screenFilesLoaded().sort()) === json([SCREEN_FILE, FLOW_FILE, HOOK_FILE].sort()), json(screenFilesLoaded()));
{
  /** The first event of a scenario run with `line` put first in the hook's file. */
  const firstEventWith = async (line) => (await runScenario(scenarios()['review: Back'], { overlay: { [HOOK_FILE]: `${line}\n${readApp(HOOK_FILE)}` } }))[0];
  const noStandIn = await firstEventWith("import { readPhrase } from '../../wallet/storage';");
  check('the helper refuses an import it has no stand-in for (the key vault, imported by the hook)',
    noStandIn[0] === 'error' && /no stand-in for the module src\/wallet\/storage\.ts/.test(noStandIn[1]), json(noStandIn));
  const noName = await firstEventWith("import { notAFunctionOfSwap } from '../../wallet/swap';");
  check('the helper refuses a name its stand-in does not have',
    noName[0] === 'error' && /has no notAFunctionOfSwap/.test(noName[1]), json(noName));
  const nowhere = await firstEventWith("import { x } from '../../wallet/no-such-module';");
  check('the helper refuses an import that does not resolve', nowhere[0] === 'error' && /does not resolve/.test(nowhere[1]), json(nowhere));
}
{
  // React Native renders a state set made after an await on a later task, so
  // two sets with only microtasks between them land in one render, and a
  // task between them gives two. The record holds the render counts, so the
  // second is a difference and the first is not.
  const SETS = '        setSentNetwork(evmChain.caip2);\n        setResult(outcome.result);';
  const withHop = (hop) => applyPairs(HOOK_FILE, readApp(HOOK_FILE), [[SETS, `        setSentNetwork(evmChain.caip2);\n        ${hop}\n        setResult(outcome.result);`]]).text;
  const micro = withHop('await Promise.resolve();');
  const macro = withHop('await new Promise((r) => setImmediate(r));');
  const microDiffs = micro === null ? ['mutant not built'] : await differing({ [HOOK_FILE]: micro }, ['swap: success']);
  check("the helper's rule: a set after one more microtask lands in the same render (no difference)", microDiffs.length === 0, microDiffs[0]);
  const macroDiffs = macro === null ? [] : await differing({ [HOOK_FILE]: macro }, ['swap: success']);
  check("the helper's rule: a set after another task is another render (a difference)", macroDiffs.length > 0, macro === null ? 'mutant not built' : 'no difference');
}

await screenMutant('an outcome mapped to another phase in the hook: an allowance not confirmed in time moves to the confirm',
  HOOK_FILE, [["go(AFTER.approve['not-confirmed']);", "go(AFTER.approve['swap-ready']);"]], ['approve: the allowance not confirmed in time']);
await screenMutant('an outcome mapped to another phase in the hook: a failed smart-account submission back to its confirm',
  HOOK_FILE, [['go(AFTER.smartSwap.failed);', 'go(AFTER.smartSwap.refreshed);']], ['smart: the submission fails']);
await screenMutant("a phase of the flow's table changed: the swap's signature shown on the confirm instead of the sending view",
  FLOW_FILE, [["    signing: 'sending',", "    signing: 'confirm',"]], ['swap: success']);
await screenMutant('the notice of a refreshed quote dropped from the swap',
  HOOK_FILE, [["        setNotice(tx('The quote was older than 60 seconds, so it was refreshed and re-checked. Review the updated numbers, then confirm again.'));\n", '']],
  ['swap: the quote is too old, refreshed and not sent']);
await screenMutant("the approval's device prompt worded otherwise",
  HOOK_FILE, [["t('prompt.swap.approve', ", "t('prompt.send.amount', "]], ['approve: the prompt refused']);
await screenMutant("the swap's result set after the phase that shows it",
  HOOK_FILE, [['        setResult(outcome.result);\n        go(AFTER.swap.sent);', '        go(AFTER.swap.sent);\n        setResult(outcome.result);']], ['swap: success']);
await screenMutant('the review\'s "Refresh quote" bound to the form\'s quote request',
  SCREEN_FILE, [['onPress={onRefreshQuote}', 'onPress={onGetQuote}']], ['review: Refresh quote']);
await screenMutant('the smart-account confirm calling the swap outside the pre-prompt guard',
  SCREEN_FILE, [['const onAaSwapTap = () => void prePrompt.guard.run((step) => onAaSwap(step));', 'const onAaSwapTap = () => void onAaSwap(() => {});']], ['smart: the prompt refused']);
// The wallet's endpoint serving another network is refused wherever a transaction is prepared.
const NETWORK_REFUSAL = "    if (fresh.network.chainId !== evmChain.caip2) {\n      throw new Error('The network changed while this screen was open. Start the swap again.');\n    }\n";
for (const scenario of [
  'review: Continue, the network changed while the screen was open',
  'approve: the network changed before the swap is prepared',
  'swap: the quote is too old and the network changed',
]) {
  await screenMutant(`the endpoint of another network accepted for a preparation; seen in "${scenario}"`, HOOK_FILE, [[NETWORK_REFUSAL, '']], [scenario]);
}
await screenMutant('the allowance poll accepting the endpoint of another network',
  HOOK_FILE, [['    if (!ep || ep.url === null || ep.network.chainId !== evmChain.caip2) {', '    if (!ep || ep.url === null) {']],
  ['approve: the network changed while waiting for the allowance']);
// The screen drops its smart-account session when the conditions it was made under no longer hold.
for (const scenario of ['smart: the active account goes away on the review, then Continue', 'smart: the active account goes away on the confirm, then the swap']) {
  await screenMutant(`the smart-account session kept when the screen's conditions for it no longer hold; seen in "${scenario}"`,
    SCREEN_FILE, [['      setSmartSession(null, null);\n      return;\n', '      return;\n']], [scenario]);
}

// ---------------------------------------------------------------------------
// 3. Each step of swap-flow.ts with recording fakes
// ---------------------------------------------------------------------------

console.log('\ncheck-swap-flow: 3. each step of swap-flow.ts with recording fakes; mutants of swap-flow.ts');

const OWNER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const SPENDER = '0xDef1C0ded9bec7F1a1670819833240f027b25EfF';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const CAIP2 = 'eip155:11155111';
const KEY_CHAIN = 'eip155:1';
const QUOTE = Object.freeze({ sellAmount: 25_000_001n, transaction: Object.freeze({ to: SPENDER }) });
const FRESH_VIEW = { quotedAt: 2, result: { ok: true, quote: QUOTE } };
const SIGNER = Object.freeze({ address: OWNER });
const EP = Object.freeze({ url: 'https://now.example/rpc' });
const SOLD = Object.freeze({ token: USDC, symbol: 'USDC' });
// The address a transaction was prepared for, told apart from the owner of the moment (the wallet's active
// address when the step runs), and the endpoint of the smart-account session, told apart from the node's.
const PREPARED = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
const BUNDLE_URL = 'https://bundle.example/rpc';
const STEP_NAMES = new Set(['signWith', 'sendEvm', 'sendAa']);

/**
 * A recording run of one step: every effect records [name, ...arguments]
 * in `log` and answers from `answers` (a value, an Error to throw, or a
 * function of the arguments); progress records ['progress:<kind>'] and the
 * pre-prompt guard's step ['step:<stage>'].
 */
function fakes(answers) {
  const log = [];
  const fx = (name, fallback) => async (...args) => {
    log.push([name, ...args]);
    const a = Object.hasOwn(answers, name) ? answers[name] : fallback;
    if (a instanceof Error) throw a;
    return typeof a === 'function' ? a(...args) : a;
  };
  const effects = {
    endpointProblem: fx('endpointProblem', null),
    requireLocalAuth: fx('requireLocalAuth', { ok: true, message: '' }),
    signWith: async (chainId, expectAddress, use) => {
      log.push(['signWith', chainId, expectAddress]);
      if (answers.signWith instanceof Error) throw answers.signWith;
      return use(SIGNER);
    },
    sendEvm: fx('sendEvm', { txid: '0xsent' }),
    sendAa: fx('sendAa', { userOpHash: '0xop' }),
    waitForAllowance: fx('waitForAllowance', true),
    allowancePollUrl: async () => EP.url,
    onPollError: () => {},
    requote: fx('requote', FRESH_VIEW),
    currentEndpoint: fx('currentEndpoint', EP),
    prepareVia: async (start, operation) => {
      log.push(['prepareVia', start.url]);
      return { value: await operation(start), url: start.url };
    },
    prepareSwapSend: fx('prepareSwapSend', { prepared: 'swap' }),
    prepareApproveSend: fx('prepareApproveSend', { prepared: 'approve' }),
    checkAllowance: fx('checkAllowance', { sufficient: false }),
    isQuoteStale: (...args) => {
      log.push(['isQuoteStale', ...args]);
      return answers.isQuoteStale ?? false;
    },
    spendingGateForQuote: fx('spendingGateForQuote', true),
    bundle: () => {
      log.push(['bundle']);
      return Object.hasOwn(answers, 'bundle') ? answers.bundle : { bundler: 'bundler', accountType: 'kernel-v3.3' };
    },
    bundleUrl: () => {
      log.push(['bundleUrl']);
      return Object.hasOwn(answers, 'bundleUrl') ? answers.bundleUrl : BUNDLE_URL;
    },
    markPreparedFrom: (address) => log.push(['markPreparedFrom', address]),
    prepareAaSwap: fx('prepareAaSwap', { prepared: 'aa' }),
    checkAaQuoteBeforeApproval: fx('checkAaQuoteBeforeApproval', undefined),
    afterDeviceApproval: fx('afterDeviceApproval', undefined),
  };
  const progress = (p) => log.push([`progress:${p.kind}`]);
  const step = (stage) => log.push([`step:${stage}`]);
  const names = () => log.map((e) => e[0]);
  const call = (name) => log.find((e) => e[0] === name);
  return { log, effects, progress, step, names, call };
}

const APPROVE_INPUT = {
  quote: QUOTE, approveQuote: { prepared: 'approval' }, quotedUrl: 'https://quoted.example/rpc', owner: OWNER, sold: SOLD,
  chainId: KEY_CHAIN, caip2: CAIP2, explorerTxBase: 'https://explorer.example/tx/', expectedSigner: () => OWNER,
};
const SWAP_INPUT = {
  sendQuote: { prepared: 'swap' }, quotedAt: 1, quotedUrl: 'https://quoted.example/rpc', owner: OWNER, sellAmount: QUOTE.sellAmount, sold: SOLD,
  chainId: KEY_CHAIN, caip2: CAIP2, explorerTxBase: 'https://explorer.example/tx/', preparedFrom: () => OWNER,
};
const SMART_INPUT = {
  aaQuote: { prepared: 'aa' }, quotedAt: 1, owner: OWNER, nodeUrl: 'https://node.example/rpc', sellAmount: QUOTE.sellAmount, sold: SOLD,
  chainId: KEY_CHAIN, caip2: CAIP2, preparedFrom: () => OWNER,
};
const REVIEW_INPUT = { quote: QUOTE, quotedAt: 1, smart: false, owner: OWNER, sold: SOLD, caip2: CAIP2 };
const REFUSED = { ok: false, message: 'Authentication failed.' };
const none = (f, list) => list.every((n) => !f.names().includes(n));
const flowsTo = (f, list) => json(f.names()) === json(list);

/** The rows of section 3 for a module with swap-flow.ts's exports, as [name, ok, detail]. */
async function stepRows(flow) {
  const rows = [];
  const row = (name, ok, detail = '') => rows.push([name, Boolean(ok), detail]);
  const run = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      row(name, false, `threw: ${e && e.message}`);
    }
  };

  // The review's "Continue".
  await run('continue', async () => {
    let f = fakes({ isQuoteStale: true });
    let out = await flow.continueFromReview(REVIEW_INPUT, f.effects, f.progress);
    row('continue: a stale quote is refreshed and nothing is prepared', out.kind === 'refreshed' && flowsTo(f, ['isQuoteStale', 'progress:refreshing', 'requote']), json(f.names()));
    f = fakes({});
    out = await flow.continueFromReview(REVIEW_INPUT, f.effects, f.progress);
    const approve = f.call('prepareApproveSend');
    row('continue: a token sale short of allowance prepares the approval of exactly the sell amount to the quote\'s contract, and no swap',
      out.kind === 'approval-ready' && approve && approve[2] === OWNER && approve[3] === USDC && approve[4] === SPENDER && approve[5] === QUOTE.sellAmount && none(f, ['prepareSwapSend']),
      json(f.log.map((e) => e.map(String))));
    f = fakes({ checkAllowance: { sufficient: true } });
    out = await flow.continueFromReview(REVIEW_INPUT, f.effects, f.progress);
    row('continue: with the allowance in place the swap is prepared, no approval', out.kind === 'swap-ready' && f.call('prepareSwapSend') && none(f, ['prepareApproveSend']), json(f.names()));
    f = fakes({});
    out = await flow.continueFromReview({ ...REVIEW_INPUT, sold: null }, f.effects, f.progress);
    row("continue: the chain's own coin needs no allowance", out.kind === 'swap-ready' && none(f, ['checkAllowance', 'prepareApproveSend']), json(f.names()));
    f = fakes({});
    out = await flow.continueFromReview({ ...REVIEW_INPUT, smart: true }, f.effects, f.progress);
    const aaPrepared = f.call('prepareAaSwap');
    row('continue: the smart-account path marks the owner and prepares one operation with the session, nothing through the node',
      out.kind === 'smart-ready' && flowsTo(f, ['isQuoteStale', 'progress:preparing', 'bundle', 'markPreparedFrom', 'prepareAaSwap']) &&
        aaPrepared[2] === OWNER && aaPrepared[3] === REVIEW_INPUT.sold && aaPrepared[4] === QUOTE,
      json(f.names()));
    f = fakes({ bundle: null });
    out = await flow.continueFromReview({ ...REVIEW_INPUT, smart: true }, f.effects, f.progress);
    row('continue: no smart-account session: nothing prepared', out.kind === 'smart-session-expired' && none(f, ['markPreparedFrom', 'prepareAaSwap']), json(f.names()));
  });

  // The approval.
  await run('approval', async () => {
    let f = fakes({});
    let out = await flow.approveAllowance(APPROVE_INPUT, f.effects, f.progress);
    row('approval: the endpoint check, the device prompt, then the signature and the send; then the wait, a new quote and the swap prepared',
      out.kind === 'swap-ready' && flowsTo(f, ['endpointProblem', 'requireLocalAuth', 'progress:signing', 'signWith', 'sendEvm', 'progress:broadcast', 'waitForAllowance', 'requote', 'currentEndpoint', 'prepareVia', 'prepareSwapSend']),
      json(f.names()));
    const signed = f.call('signWith');
    const sent = f.call('sendEvm');
    row('approval: signed by the key of the address it was prepared for, sent through the endpoint it was prepared through',
      signed && signed[1] === KEY_CHAIN && signed[2] === OWNER && sent && sent[1] === APPROVE_INPUT.quotedUrl && sent[3] === APPROVE_INPUT.approveQuote && f.call('endpointProblem')?.[1] === APPROVE_INPUT.quotedUrl,
      json([signed, sent]));
    f = fakes({});
    await flow.approveAllowance({ ...APPROVE_INPUT, expectedSigner: () => PREPARED }, f.effects, f.progress);
    row('approval: the signature is asked for the address the approval was prepared for, not the owner of the moment',
      f.call('signWith')?.[2] === PREPARED, json(f.call('signWith') ?? null));
    f = fakes({});
    await flow.approveAllowance({ ...APPROVE_INPUT, expectedSigner: () => null }, f.effects, f.progress);
    row("approval: with no address recorded for the preparation, the signature is asked with an empty expected address (''), not the owner's",
      f.call('signWith')?.[2] === '', json(f.call('signWith') ?? null));
    f = fakes({ endpointProblem: 'The endpoint changed.' });
    out = await flow.approveAllowance(APPROVE_INPUT, f.effects, f.progress);
    row('approval: the endpoint changed: nothing prompted, signed or sent', out.kind === 'endpoint-changed' && none(f, ['requireLocalAuth', 'signWith', 'sendEvm']), json(f.names()));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.approveAllowance(APPROVE_INPUT, f.effects, f.progress);
    row('approval: the prompt refused: nothing signed or sent', out.kind === 'not-approved' && out.message === REFUSED.message && none(f, ['progress:signing', 'signWith', 'sendEvm']), json(f.names()));
    f = fakes({ waitForAllowance: false });
    out = await flow.approveAllowance(APPROVE_INPUT, f.effects, f.progress);
    row('approval: an allowance not confirmed in time is never treated as given: no new quote, no swap prepared',
      out.kind === 'not-confirmed' && out.txid === '0xsent' && none(f, ['requote', 'prepareSwapSend']), json(f.names()));
    f = fakes({ requote: { quotedAt: 2, result: { ok: true, quote: { ...QUOTE, transaction: { to: '0x0000000000001fF3684f28c67538d4D072C22734' } } } } });
    out = await flow.approveAllowance(APPROVE_INPUT, f.effects, f.progress);
    row('approval: a new quote through another contract is not chained to another approval', out.kind === 'spender-changed' && none(f, ['prepareSwapSend']), json(f.names()));
    f = fakes({ signWith: new Error('key unavailable') });
    out = await flow.approveAllowance(APPROVE_INPUT, f.effects, f.progress);
    row('approval: a failed signature is a failure and nothing is sent', out.kind === 'failed' && none(f, ['sendEvm', 'waitForAllowance']), json(f.names()));
    f = fakes({ requireLocalAuth: new Error('prompt unavailable') });
    const thrown = await flow.approveAllowance(APPROVE_INPUT, f.effects, f.progress).then(() => null, (e) => e);
    row('approval: a device prompt that throws rejects the step, nothing signed (the record holds the old handler doing the same)',
      thrown instanceof Error && thrown.message === 'prompt unavailable' && none(f, ['signWith', 'sendEvm']), json(f.names()));
  });

  // The swap from the regular account.
  await run('swap', async () => {
    let f = fakes({});
    let out = await flow.swapFromAccount(SWAP_INPUT, f.effects, f.progress);
    row('swap: the age of the quote, the endpoint check, the spending limits, the device prompt, then the signature and the send',
      out.kind === 'sent' && flowsTo(f, ['isQuoteStale', 'endpointProblem', 'spendingGateForQuote', 'requireLocalAuth', 'progress:signing', 'signWith', 'sendEvm']), json(f.names()));
    const gate = f.call('spendingGateForQuote')?.[1];
    row('swap: the spending limits are asked about the prepared transaction, the sell side counted',
      gate && gate.chain === CAIP2 && gate.owner === OWNER && gate.from === OWNER && gate.quote === SWAP_INPUT.sendQuote && gate.url === SWAP_INPUT.quotedUrl &&
        json(gate.quoteOutflows?.map((o) => [o.token, String(o.amount)])) === json([[USDC, String(QUOTE.sellAmount)]]),
      JSON.stringify(gate ?? null, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v)));
    f = fakes({});
    await flow.swapFromAccount({ ...SWAP_INPUT, sold: null }, f.effects, f.progress);
    row("swap: the chain's own coin sold: no token outflow given to the spending limits", f.call('spendingGateForQuote') && !('quoteOutflows' in f.call('spendingGateForQuote')[1]), json(f.names()));
    const signed = f.call('signWith');
    row('swap: signed by the key of the address it was prepared for', signed && signed[1] === KEY_CHAIN && signed[2] === OWNER, json(signed));
    f = fakes({});
    await flow.swapFromAccount({ ...SWAP_INPUT, preparedFrom: () => PREPARED }, f.effects, f.progress);
    let asked = f.call('spendingGateForQuote')?.[1];
    row('swap: the spending limits are asked for the address the swap was prepared for (owner and from), not the owner of the moment',
      asked?.owner === PREPARED && asked?.from === PREPARED, json([asked?.owner, asked?.from]));
    row('swap: the signature is asked for the address the swap was prepared for, not the owner of the moment',
      f.call('signWith')?.[2] === PREPARED, json(f.call('signWith') ?? null));
    f = fakes({});
    await flow.swapFromAccount({ ...SWAP_INPUT, preparedFrom: () => null }, f.effects, f.progress);
    asked = f.call('spendingGateForQuote')?.[1];
    row('swap: with no address recorded for the preparation, the spending limits are asked for the owner (owner and from)',
      asked?.owner === OWNER && asked?.from === OWNER, json([asked?.owner, asked?.from]));
    row("swap: with no address recorded for the preparation, the signature is asked with an empty expected address (''), not the owner's",
      f.call('signWith')?.[2] === '', json(f.call('signWith') ?? null));
    f = fakes({ isQuoteStale: true });
    out = await flow.swapFromAccount(SWAP_INPUT, f.effects, f.progress);
    row('swap: a stale quote is refreshed and prepared again, and nothing is prompted, signed or sent',
      out.kind === 'refreshed' && flowsTo(f, ['isQuoteStale', 'progress:refreshing', 'requote', 'currentEndpoint', 'prepareVia', 'prepareSwapSend']), json(f.names()));
    f = fakes({ endpointProblem: 'The endpoint changed.' });
    out = await flow.swapFromAccount(SWAP_INPUT, f.effects, f.progress);
    row('swap: the endpoint changed: no spending check, nothing prompted, signed or sent', out.kind === 'endpoint-changed' && none(f, ['spendingGateForQuote', 'requireLocalAuth', 'signWith', 'sendEvm']), json(f.names()));
    f = fakes({ spendingGateForQuote: false });
    out = await flow.swapFromAccount(SWAP_INPUT, f.effects, f.progress);
    row('swap: over the spending limits: nothing prompted, signed or sent', out.kind === 'over-limit' && none(f, ['requireLocalAuth', 'signWith', 'sendEvm']), json(f.names()));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.swapFromAccount(SWAP_INPUT, f.effects, f.progress);
    row('swap: the prompt refused: nothing signed or sent', out.kind === 'not-approved' && none(f, ['progress:signing', 'signWith', 'sendEvm']), json(f.names()));
  });

  // The swap as one smart-account operation.
  await run('smart', async () => {
    let f = fakes({});
    let out = await flow.swapFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the session, the age of the quote, the endpoint, the fee floor, "final", the spending limits, the device prompt, "approved", then the signature and the submission',
      out.kind === 'submitted' && out.userOpHash === '0xop' &&
        flowsTo(f, ['bundle', 'isQuoteStale', 'bundleUrl', 'endpointProblem', 'checkAaQuoteBeforeApproval', 'step:final', 'spendingGateForQuote', 'requireLocalAuth', 'afterDeviceApproval', 'progress:signing', 'signWith', 'sendAa']),
      json(f.names()));
    const submitted = f.call('sendAa');
    row("smart: the submission goes to the pending registry as a 'swap', signed by the owner key it was prepared for",
      submitted && submitted[3] === SMART_INPUT.aaQuote && json(submitted[4]) === json({ kind: 'swap' }) && f.call('signWith')?.[2] === OWNER, json(submitted));
    // afterDeviceApproval resolves only when the screen has drawn the "approved" line: nothing may be signed before.
    let release;
    f = fakes({ afterDeviceApproval: () => new Promise((r) => { release = r; }) });
    const pending = flow.swapFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
    const beforeRelease = f.names().includes('signWith');
    if (release) release();
    out = await pending;
    row('smart: nothing is signed until the "approved" stage has been drawn (afterDeviceApproval awaited)',
      typeof release === 'function' && !beforeRelease && out.kind === 'submitted', json(f.names()));
    f = fakes({});
    await flow.swapFromSmartAccount({ ...SMART_INPUT, preparedFrom: () => PREPARED }, f.effects, f.step, f.progress);
    let asked = f.call('spendingGateForQuote')?.[1];
    row('smart: the spending limits are asked for the address the operation was prepared for (owner and from), not the owner of the moment',
      asked?.owner === PREPARED && asked?.from === PREPARED, json([asked?.owner, asked?.from]));
    row('smart: the signature is asked for the address the operation was prepared for, not the owner of the moment',
      f.call('signWith')?.[2] === PREPARED, json(f.call('signWith') ?? null));
    f = fakes({});
    await flow.swapFromSmartAccount({ ...SMART_INPUT, preparedFrom: () => null }, f.effects, f.step, f.progress);
    asked = f.call('spendingGateForQuote')?.[1];
    row('smart: with no address recorded for the preparation, the spending limits are asked for the owner (owner and from)',
      asked?.owner === OWNER && asked?.from === OWNER, json([asked?.owner, asked?.from]));
    row("smart: with no address recorded for the preparation, the signature is asked with an empty expected address (''), not the owner's",
      f.call('signWith')?.[2] === '', json(f.call('signWith') ?? null));
    f = fakes({});
    out = await flow.swapFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    asked = f.call('spendingGateForQuote')?.[1];
    row("smart: the endpoint check and the spending limits are given the endpoint of the session, not the node's",
      out.kind === 'submitted' && f.call('endpointProblem')?.[1] === BUNDLE_URL && asked?.url === BUNDLE_URL && SMART_INPUT.nodeUrl !== BUNDLE_URL,
      json([f.call('endpointProblem') ?? null, asked?.url]));
    f = fakes({ bundleUrl: null });
    out = await flow.swapFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    asked = f.call('spendingGateForQuote')?.[1];
    row("smart: with no session endpoint, the endpoint check is not asked and the spending limits are given the node's endpoint",
      out.kind === 'submitted' && none(f, ['endpointProblem']) && asked?.url === SMART_INPUT.nodeUrl, json([f.names(), asked?.url]));
    f = fakes({ bundle: null });
    out = await flow.swapFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: no session: nothing checked, prompted, signed or sent', out.kind === 'session-expired' && flowsTo(f, ['bundle']), json(f.names()));
    f = fakes({ isQuoteStale: true });
    out = await flow.swapFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: a stale quote is refreshed and prepared again with the smart account, and nothing is prompted, signed or sent',
      out.kind === 'refreshed' && flowsTo(f, ['bundle', 'isQuoteStale', 'progress:refreshing', 'requote', 'markPreparedFrom', 'prepareAaSwap']), json(f.names()));
    f = fakes({ endpointProblem: 'The endpoint changed.' });
    out = await flow.swapFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the endpoint changed: nothing prompted, signed or sent', out.kind === 'endpoint-changed' && none(f, ['checkAaQuoteBeforeApproval', 'requireLocalAuth', ...STEP_NAMES]), json(f.names()));
    f = fakes({ checkAaQuoteBeforeApproval: new Error('fee floor rose') });
    out = await flow.swapFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the fee floor rose: back to the review before "final", the spending limits and the prompt',
      out.kind === 'floor-rose' && none(f, ['step:final', 'spendingGateForQuote', 'requireLocalAuth', ...STEP_NAMES]), json(f.names()));
    f = fakes({ spendingGateForQuote: false });
    out = await flow.swapFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: over the spending limits: nothing prompted, signed or sent', out.kind === 'over-limit' && none(f, ['requireLocalAuth', 'afterDeviceApproval', ...STEP_NAMES]), json(f.names()));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.swapFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the prompt refused: no "approved" stage, nothing signed or sent', out.kind === 'not-approved' && none(f, ['afterDeviceApproval', 'progress:signing', ...STEP_NAMES]), json(f.names()));
    f = fakes({ signWith: new Error('key unavailable') });
    out = await flow.swapFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: a failed signature is a failure and nothing is submitted', out.kind === 'failed' && none(f, ['sendAa']), json(f.names()));
  });
  return rows;
}

const FLOW = await import(pathToFileURL(join(APP_ROOT, FLOW_FILE)).href);
const REAL_ROWS = await stepRows(FLOW);
for (const [name, ok, detail] of REAL_ROWS) check(name, ok, detail);

const flowMutants = mutantLoader({ root: APP_ROOT, tag: 'swap-flow' });
/** A mutant of swap-flow.ts, caught when the row named `rowName` fails on it. */
async function flowMutant(what, pairs, rowName) {
  const name = `MUTANT (${what}) is caught by "${rowName}"`;
  if (!REAL_ROWS.some(([n]) => n === rowName)) {
    check(name, false, `no row named ${rowName}`);
    return;
  }
  // Each anchor must be found exactly once, in the text it is applied to.
  const { text, why } = applyPairs(FLOW_FILE, readApp(FLOW_FILE), pairs);
  if (text === null) {
    check(name, false, why);
    return;
  }
  let mod;
  try {
    mod = await flowMutants.mutate(FLOW_FILE, pairs);
  } catch (e) {
    check(name, false, `mutant not built: ${e.message}`);
    return;
  }
  const rows = await stepRows(mod);
  const hit = rows.find(([n]) => n === rowName);
  check(name, hit !== undefined && !hit[1], hit ? 'the row passed on the mutant' : 'the row did not run on the mutant');
}

const AUTH = "  const auth = await requireLocalAuth();\n  if (!auth.ok) return { kind: 'not-approved', message: auth.message };\n";
// The anchors of the two mutants that move the device prompt hold no line of the signature itself, so a change
// of what the signature is asked for leaves them built.
await flowMutant('the spending limits and the device prompt swapped in the swap from the regular account', [
  ['  // App-enforced spending limits: the sell side, after the eth_call gate,\n', `${AUTH}  // App-enforced spending limits: the sell side, after the eth_call gate,\n`],
  [`  if (!withinLimits) return { kind: 'over-limit' };\n${AUTH}  progress({ kind: 'signing' });\n`, "  if (!withinLimits) return { kind: 'over-limit' };\n  progress({ kind: 'signing' });\n"],
], 'swap: over the spending limits: nothing prompted, signed or sent');
await flowMutant('the endpoint check dropped from the approval', [
  ["  const changed = await endpointProblem(approveUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n", ''],
], 'approval: the endpoint changed: nothing prompted, signed or sent');
await flowMutant('the approval signed before the device prompt', [
  [`  if (changed) return { kind: 'endpoint-changed', message: changed };\n${AUTH}  progress({ kind: 'signing' });\n`,
    "  if (changed) return { kind: 'endpoint-changed', message: changed };\n  progress({ kind: 'signing' });\n"],
  ["    progress({ kind: 'broadcast', txid: sent.txid });\n",
    "    const auth = await requireLocalAuth();\n    if (!auth.ok) return { kind: 'not-approved', message: auth.message };\n    progress({ kind: 'broadcast', txid: sent.txid });\n"],
], 'approval: the prompt refused: nothing signed or sent');
await flowMutant('a refused prompt ignored in the smart-account swap', [
  ["  if (!auth.ok) return { kind: 'not-approved', message: auth.message };\n  await afterDeviceApproval(step);", '  void auth;\n  await afterDeviceApproval(step);'],
], 'smart: the prompt refused: no "approved" stage, nothing signed or sent');
await flowMutant('a stale quote sent from the regular account', [
  ['  if (isQuoteStale(input.quotedAt)) {\n    progress({ kind: \'refreshing\' });\n    try {\n      const view = await effects.requote();\n      if (!view || !view.result.ok) return { kind: \'refresh-failed\', failure: view && view.result.ok === false ? view.result : null };\n      const refreshed',
    '  if (isQuoteStale(input.quotedAt) && false) {\n    progress({ kind: \'refreshing\' });\n    try {\n      const view = await effects.requote();\n      if (!view || !view.result.ok) return { kind: \'refresh-failed\', failure: view && view.result.ok === false ? view.result : null };\n      const refreshed'],
], 'swap: a stale quote is refreshed and prepared again, and nothing is prompted, signed or sent');
await flowMutant('an allowance not confirmed treated as given', [
  ["    if (!confirmed) return { kind: 'not-confirmed', txid: sent.txid };\n", '    void confirmed;\n'],
], 'approval: an allowance not confirmed in time is never treated as given: no new quote, no swap prepared');
await flowMutant("the smart-account submission without the 'swap' kind", [
  ["sendAa(bundle, signer, aaQuote, { kind: 'swap' })", 'sendAa(bundle, signer, aaQuote, { kind: \'send\' })'],
], "smart: the submission goes to the pending registry as a 'swap', signed by the owner key it was prepared for");
await flowMutant('the "approved" stage not awaited', [
  ['  await afterDeviceApproval(step);', '  void afterDeviceApproval(step);'],
], 'smart: nothing is signed until the "approved" stage has been drawn (afterDeviceApproval awaited)');
await flowMutant('an approval for more than the sell amount', [
  ['const prepared = await effects.prepareApproveSend(ep.url, input.owner, input.sold.token, quote.transaction.to, amount, input.caip2);',
    'const prepared = await effects.prepareApproveSend(ep.url, input.owner, input.sold.token, quote.transaction.to, amount * 2n, input.caip2);'],
], "continue: a token sale short of allowance prepares the approval of exactly the sell amount to the quote's contract, and no swap");
await flowMutant('a missing smart-account session not refused on Continue', [
  ["      if (!bundle) return { kind: 'smart-session-expired' };\n", ''],
], 'continue: no smart-account session: nothing prepared');
await flowMutant('the swap contract of the new quote not compared after the approval', [
  ["    if (fresh.transaction.to.toLowerCase() !== quote.transaction.to.toLowerCase()) return { kind: 'spender-changed' };\n", ''],
], 'approval: a new quote through another contract is not chained to another approval');

// The address a transaction was prepared for, in each place a step passes it on.
const SIGN_APPROVAL = "const sent = await signWith(input.chainId, input.expectedSigner() ?? '', (signer) =>";
const SIGN_SWAP = "const sent = await signWith(input.chainId, input.preparedFrom() ?? '', (signer) =>";
const SIGN_SMART = "const { userOpHash } = await signWith(input.chainId, input.preparedFrom() ?? '', (signer) =>";
const SWAP_FROM = 'const swapFrom = input.preparedFrom() ?? input.owner;';
const SMART_OWNER = '    owner: input.preparedFrom() ?? input.owner,\n    from: input.preparedFrom() ?? input.owner,\n    quote: aaQuote,\n';
const smartGate = (owner, from) => `    owner: ${owner},\n    from: ${from},\n    quote: aaQuote,\n`;
for (const [what, pairs, rowName] of [
  ['the approval signed for the owner of the moment', [[SIGN_APPROVAL, SIGN_APPROVAL.replace("input.expectedSigner() ?? ''", 'input.owner')]],
    'approval: the signature is asked for the address the approval was prepared for, not the owner of the moment'],
  ['the approval signed for the owner when no address was recorded', [[SIGN_APPROVAL, SIGN_APPROVAL.replace("?? ''", '?? input.owner')]],
    "approval: with no address recorded for the preparation, the signature is asked with an empty expected address (''), not the owner's"],
  ['the spending limits of the swap asked for the owner of the moment', [[SWAP_FROM, 'const swapFrom = input.owner;']],
    'swap: the spending limits are asked for the address the swap was prepared for (owner and from), not the owner of the moment'],
  ['the spending limits of the swap told the owner of the moment as the owner', [['    owner: swapFrom,\n', '    owner: input.owner,\n']],
    'swap: the spending limits are asked for the address the swap was prepared for (owner and from), not the owner of the moment'],
  ['the spending limits of the swap told the owner of the moment as the sender', [['    from: swapFrom,\n', '    from: input.owner,\n']],
    'swap: the spending limits are asked for the address the swap was prepared for (owner and from), not the owner of the moment'],
  ['the spending limits of the swap asked for no address when none was recorded', [[SWAP_FROM, "const swapFrom = input.preparedFrom() ?? '';"]],
    'swap: with no address recorded for the preparation, the spending limits are asked for the owner (owner and from)'],
  ['the swap signed for the owner of the moment', [[SIGN_SWAP, SIGN_SWAP.replace("input.preparedFrom() ?? ''", 'input.owner')]],
    'swap: the signature is asked for the address the swap was prepared for, not the owner of the moment'],
  ['the swap signed for the owner when no address was recorded', [[SIGN_SWAP, SIGN_SWAP.replace("?? ''", '?? input.owner')]],
    "swap: with no address recorded for the preparation, the signature is asked with an empty expected address (''), not the owner's"],
  ['the spending limits of the smart-account swap told the owner of the moment as the owner', [[SMART_OWNER, smartGate('input.owner', 'input.preparedFrom() ?? input.owner')]],
    'smart: the spending limits are asked for the address the operation was prepared for (owner and from), not the owner of the moment'],
  ['the spending limits of the smart-account swap told the owner of the moment as the sender', [[SMART_OWNER, smartGate('input.preparedFrom() ?? input.owner', 'input.owner')]],
    'smart: the spending limits are asked for the address the operation was prepared for (owner and from), not the owner of the moment'],
  ['the spending limits of the smart-account swap told no owner when no address was recorded', [[SMART_OWNER, smartGate("input.preparedFrom() ?? ''", 'input.preparedFrom() ?? input.owner')]],
    'smart: with no address recorded for the preparation, the spending limits are asked for the owner (owner and from)'],
  ['the spending limits of the smart-account swap told no sender when no address was recorded', [[SMART_OWNER, smartGate('input.preparedFrom() ?? input.owner', "input.preparedFrom() ?? ''")]],
    'smart: with no address recorded for the preparation, the spending limits are asked for the owner (owner and from)'],
  ['the smart-account swap signed for the owner of the moment', [[SIGN_SMART, SIGN_SMART.replace("input.preparedFrom() ?? ''", 'input.owner')]],
    'smart: the signature is asked for the address the operation was prepared for, not the owner of the moment'],
  ['the smart-account swap signed for the owner when no address was recorded', [[SIGN_SMART, SIGN_SMART.replace("?? ''", '?? input.owner')]],
    "smart: with no address recorded for the preparation, the signature is asked with an empty expected address (''), not the owner's"],
  // The endpoint of the smart-account session.
  ["the spending limits of the smart-account swap given the node's endpoint", [['    url: bundleUrl ?? input.nodeUrl,\n', '    url: input.nodeUrl,\n']],
    "smart: the endpoint check and the spending limits are given the endpoint of the session, not the node's"],
  ['the spending limits of the smart-account swap given no endpoint when the session has none', [['    url: bundleUrl ?? input.nodeUrl,\n', "    url: bundleUrl ?? '',\n"]],
    "smart: with no session endpoint, the endpoint check is not asked and the spending limits are given the node's endpoint"],
  ["the endpoint check of the smart-account swap given the node's endpoint", [['const changed = bundleUrl ? await endpointProblem(bundleUrl) : null;', 'const changed = await endpointProblem(input.nodeUrl);']],
    "smart: the endpoint check and the spending limits are given the endpoint of the session, not the node's"],
  ['the endpoint check of the smart-account swap asked when the session has no endpoint', [['const changed = bundleUrl ? await endpointProblem(bundleUrl) : null;', 'const changed = await endpointProblem(bundleUrl ?? input.nodeUrl);']],
    "smart: with no session endpoint, the endpoint check is not asked and the spending limits are given the node's endpoint"],
]) {
  await flowMutant(what, pairs, rowName);
}

// ---------------------------------------------------------------------------
// 4. What swap-flow.ts loads and reaches
// ---------------------------------------------------------------------------

console.log('\ncheck-swap-flow: 4. swap-flow.ts loads and reaches nothing of React Native, AsyncStorage, the key vault or the device prompt');
{
  const NATIVE = /^(react-native|@react-native-async-storage\/async-storage|expo-secure-store|expo-local-authentication)(\/|$)/;
  // The wallet provider is WalletContext.tsx and the hooks it is composed of (wallet-provider-source.mjs).
  const VAULT_FILES = ['src/wallet/storage.ts', 'src/wallet/store-keys.ts', 'src/wallet/biometric.ts', ...WALLET_PROVIDER_FILES];
  // Loading swap-flow.ts loads nothing: its import closure (every file it imports at run time, and every file those
  // import) is the file itself, with no package. Its type imports are erased.
  const closureOf = (q) => q.importClosure(FLOW_FILE);
  const c = closureOf(appSource);
  check('swap-flow.ts loads nothing at run time: its import closure is the file itself, with no package and no dynamic load',
    json(c.files) === json([FLOW_FILE]) && c.packages.length === 0 && c.dynamic.length === 0 && c.unresolved.length === 0, json(c));
  const helperImport = appSource.withOverlay({
    'src/screens/swap/moved-call-mutant.ts': "import { readPhrase } from '../../wallet/storage';\nexport const moved = readPhrase;\n",
    [FLOW_FILE]: appSource.withCallInjected(FLOW_FILE, null, { importLine: "import { moved } from './moved-call-mutant';", statement: 'void moved;' }),
  });
  check('mutant caught: storage.ts imported by a new file that swap-flow.ts imports', closureOf(helperImport).files.includes('src/wallet/storage.ts'));
  const nativeImport = appSource.withOverlay({ [FLOW_FILE]: `import { Alert } from 'react-native';\n${readApp(FLOW_FILE)}` });
  check('mutant caught: swap-flow.ts importing react-native', closureOf(nativeImport).packages.some((p) => NATIVE.test(p.module)), json(closureOf(nativeImport).packages));
  // Every effect swap-flow.ts uses comes in as a parameter (the list "swap: swap-flow.ts" names each one); nothing it
  // runs, in itself or in any app file it calls, reaches React Native, AsyncStorage, the secure store, the device
  // prompt's module or the key vault.
  const rows = reachCheckRows(appSource, {
    label: 'swap-flow.ts: no React Native, AsyncStorage, key vault or device prompt',
    rel: FLOW_FILE,
    forbidden: (n) => NATIVE.test(n) || /^(readPhrase|loadMnemonic|mnemonicToSeed|readSecureItem|AsyncStorage)$/.test(n),
    forbiddenFile: (f) => VAULT_FILES.includes(f),
    mutant: [
      { name: 'Alert', from: 'react-native', call: (n) => `${n}.alert('x')` },
      { name: 'requireLocalAuth', from: '../../wallet/biometric', call: (n) => `${n}('x')` },
      { name: 'readPhrase', from: '../../wallet/storage', call: (n) => `${n}('x')` },
    ],
    expected: blindSpotList('swap: swap-flow.ts'),
    listName: '"swap: swap-flow.ts"',
  });
  for (const [name, ok, detail] of rows) check(name, ok, detail);
}

// ---------------------------------------------------------------------------
// 5. The notice of a refreshed quote is announced
// ---------------------------------------------------------------------------

// A quote older than 60 seconds is refreshed and nothing is sent; the notice
// that says so is drawn in a WarningBox with `announce` (src/ui/WarningBox.tsx:
// one accessible element, a polite live region, and the screen reader's focus
// moved onto it once it has been laid out), on the view the person lands on.
// The same slot of the swap confirm carries the notice of the quote refreshed
// after an approval. Read from the views the scenarios render (the record of
// section 1 holds the flow, which this does not change).
console.log('\ncheck-swap-flow: 5. the notice of a refreshed quote is announced');
const NOTICE_VIEWS = [
  ['review: Continue with a stale quote refreshes it', 'the review'],
  ['swap: the quote is too old, refreshed and not sent', 'the swap confirm'],
  ['smart: the quote is too old, refreshed and not sent', 'the smart-account confirm'],
  ['approve: success, a failed poll reported', 'the swap confirm after the approval'],
];
/** What is wrong with the notice on the last view of scenario `name`: '' when the notice last set is drawn once, in an announcing WarningBox, and in no plain Text. */
async function noticeProblem(name, overlay = null) {
  let last = [];
  const trace = await runScenario(scenarios()[name], { overlay, onView: (els) => { last = els; } });
  const loadError = trace.find((e) => e[0] === 'error');
  if (loadError) return `the scenario did not run: ${json(loadError)}`;
  const notice = trace.filter((e) => e[0] === 'set' && e[1] === 'notice').at(-1)?.[2];
  if (typeof notice !== 'string' || notice === '') return 'no notice was set';
  const boxes = last.filter((e) => e.type === 'WarningBox' && textOf(e) === notice);
  if (boxes.length !== 1) return `${boxes.length} WarningBox elements show the notice`;
  if (boxes[0].props.announce !== true) return 'the WarningBox that shows the notice is not announced';
  const plain = last.filter((e) => e.type === 'Text' && textOf(e) === notice);
  return plain.length > 0 ? `the notice is also drawn in ${plain.length} plain Text element(s)` : '';
}
for (const [name, where] of NOTICE_VIEWS) {
  const problem = await noticeProblem(name);
  check(`${where}: the notice is drawn in one WarningBox with announce, and in no plain Text (${name})`, problem === '', problem);
}
/** The screen with the `n`th (1-based) occurrence of `from` replaced; null when there are fewer. */
function nthReplaced(text, from, to, n) {
  let at = -1;
  for (let i = 0; i < n; i += 1) {
    at = text.indexOf(from, at + 1);
    if (at < 0) return null;
  }
  return `${text.slice(0, at)}${to}${text.slice(at + from.length)}`;
}
const NOTICE_SITE = '{notice ? <WarningBox announce>{notice}</WarningBox> : null}';
const screenNow = readApp(SCREEN_FILE);
// The three sites in source order: the smart-account confirm, the swap confirm, the review.
for (const [n, what, to, name] of [
  [1, "the smart-account confirm's notice not announced", '{notice ? <WarningBox>{notice}</WarningBox> : null}', 'smart: the quote is too old, refreshed and not sent'],
  [2, "the swap confirm's notice not announced", '{notice ? <WarningBox>{notice}</WarningBox> : null}', 'swap: the quote is too old, refreshed and not sent'],
  [2, "the notice after the approval not announced", '{notice ? <WarningBox>{notice}</WarningBox> : null}', 'approve: success, a failed poll reported'],
  [3, "the review's notice back in a plain Text", '{notice ? <Text style={[styles.notice, { color: theme.accent }]}>{notice}</Text> : null}', 'review: Continue with a stale quote refreshes it'],
]) {
  const mutant = nthReplaced(screenNow, NOTICE_SITE, to, n);
  if (mutant === null) {
    check(`MUTANT (${what}) is caught`, false, `mutant not built: fewer than ${n} notice sites in ${SCREEN_FILE}`);
    continue;
  }
  const problem = await noticeProblem(name, { [SCREEN_FILE]: mutant });
  check(`MUTANT (${what}) is caught`, problem !== '' && !problem.startsWith('the scenario did not run'), problem || 'no problem found');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
