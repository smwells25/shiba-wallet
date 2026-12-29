// Entirely OFFLINE: the Lend screen's flow, held to a record of what the
// screen did before its flow was separated from its layout.
//
// The screen signs and sends three kinds of transaction: the exact approval
// of USDC from the regular account, the supply or withdrawal from the regular
// account, and the whole plan as one smart-account operation. Each is guarded
// by a sequence of checks that must come before the device prompt and the
// signature. The flow (the phase type, the transitions and each step that has
// an effect) lives in src/screens/lend/lend-flow.ts, plain TypeScript that
// receives every effect it uses; src/screens/lend/useLendFlow.ts binds it to
// React state, supplies the real effects and hands every message to one
// presenter; src/screens/LendScreen.tsx lays the views out.
//
//   0. The rules of the helper's stand-in React and loader, on which the
//      record rests (flow-trace-probe.mjs). When one does not hold, the rest
//      of this suite is not run.
//   1. The record (fixtures/lend-trace-before.json): the screen run under
//      Node by lend-trace.mjs (Lend's table on flow-trace.mjs; see the headers
//      of both), scenario by scenario, from the tree before the flow was
//      separated. Every scenario of the current tree must give the same trace:
//      every call of the wallet, the network, the lending reads and
//      preparations, the device prompt, the signature and the alerts, in order
//      and with its arguments; every state set, in order and with its value;
//      the headers and buttons of the view the person lands on after each
//      step, the renders it took, and what the view draws (every element and
//      the props it is given).
//   2. The helper's own rules (its refusal of an import it has no stand-in
//      for), the world's values kept apart, and mutants of the screen's files
//      caught by the record.
//   3. Each step function of lend-flow.ts run with recording fakes whose
//      confusable arguments have distinct values: its gates in the order the
//      old handler had them, the signature last, nothing signed or sent when a
//      gate refuses, and each argument passed on; with planted mutants of
//      lend-flow.ts, each caught by a named line.
//   4. lend-flow.ts loads nothing and reaches nothing of React Native,
//      AsyncStorage, the key vault, the device prompt or the signer, with
//      mutants.
//
// A mutant that cannot be built is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-lend-flow.mjs
//
// The record was taken from the tree before the flow was separated with
//
//   node scripts/check-lend-flow.mjs --record
//
// which refuses a tree that has src/screens/lend/lend-flow.ts. A later tree
// brings it up to date in two cases only, by the modes of flow-rerecord.mjs
// (whose header says each condition):
//
//   node scripts/check-lend-flow.mjs --re-record
//
// when only what the screen draws changed: it refuses, and writes nothing,
// unless the scenarios are the same and every event other than the drawing
// (and a view's headers) is the record's; it prints each view drawn
// differently. And
//
//   node scripts/check-lend-flow.mjs --add-scenarios
//
// for a scenario new in lend-trace.mjs, run on the screen code the record was
// taken from: it refuses unless every recorded scenario gives its recorded
// trace in full. A change of what the screen does (a step, an argument, a
// button, an alert) is refused by both: it is a change of the record, made
// and reviewed on its own.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { APP_ROOT, appSource, blindSpotList, reachCheckRows } from './source-query.mjs';
import { WALLET_PROVIDER_FILES } from './wallet-provider-source.mjs';
import { scenarioConfusableProblems } from './flow-trace.mjs';
import * as FLOW_TRACE from './flow-trace.mjs';
import { probeRows } from './flow-trace-probe.mjs';
import { reRecordCommand } from './flow-rerecord.mjs';
import { LEND_WORLD_RULE, runScenario, scenarios, screenFilesLoaded } from './lend-trace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'lend-trace-before.json');
const FLOW_FILE = 'src/screens/lend/lend-flow.ts';
const HOOK_FILE = 'src/screens/lend/useLendFlow.ts';
const SCREEN_FILE = 'src/screens/LendScreen.tsx';
const SUMMARY_FILE = 'src/screens/lend/lend-summary.ts';
const readApp = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');
const json = (v) => JSON.stringify(v);
const jsonBig = (v) => JSON.stringify(v ?? null, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x));

/** The traces of every scenario of a tree (with `overlay` texts in place of files). */
async function tracesOf(overlay = null) {
  const out = {};
  for (const [name, scenario] of Object.entries(scenarios())) out[name] = await runScenario(scenario, { overlay });
  return out;
}

// The scenarios whose recorded trace holds an unhandled rejection: the old
// handlers let a throwing device prompt escape (`void onApprove()`, `void
// onSend()`, and the smart-account handler under `void prePrompt.guard.run`).
const EXPECTED_UNHANDLED = new Set(['regular: the prompt throws', 'approve: the prompt throws', 'smart: the prompt throws']);

if (process.argv.includes('--record')) {
  if (existsSync(join(APP_ROOT, FLOW_FILE))) {
    console.error(`refused: this tree has ${FLOW_FILE}; the record is taken only from the tree before the flow was separated`);
    process.exit(1);
  }
  const traces = await tracesOf();
  const broken = Object.entries(traces).filter(([name, t]) => t.some((e) => e[0] === 'error' || (e[0] === 'unhandled rejection' && !EXPECTED_UNHANDLED.has(name))));
  const missing = [...EXPECTED_UNHANDLED].filter((name) => !traces[name]?.some((e) => e[0] === 'unhandled rejection'));
  if (broken.length > 0 || missing.length > 0) {
    console.error(`refused: ${broken.length} scenario(s) could not be run: ${broken.map(([name, t]) => `${name}: ${json(t.find((e) => e[0] === 'error' || e[0] === 'unhandled rejection'))}`).join('; ')}`);
    if (missing.length > 0) console.error(`refused: no unhandled rejection where one is expected: ${missing.join('; ')}`);
    process.exit(1);
  }
  // One event per line, so a difference reads as a line of a diff.
  const body = Object.entries(traces).map(([name, t]) => `  ${json(name)}: [\n${t.map((e) => `   ${json(e)}`).join(',\n')}\n  ]`).join(',\n');
  writeFileSync(FIXTURE_FILE, `{\n "scenarios": {\n${body}\n }\n}\n`);
  console.log(`recorded ${Object.keys(traces).length} scenarios to ${FIXTURE_FILE}`);
  process.exit(0);
}

// --re-record and --add-scenarios (flow-rerecord.mjs): each exits when asked for, and returns otherwise.
await reRecordCommand({ argv: process.argv, who: 'check-lend-flow', fixtureFile: FIXTURE_FILE, flowFile: FLOW_FILE, appRoot: APP_ROOT, tracesOf: () => tracesOf() });

/** The first difference between two traces, as text; '' when they are the same. */
function firstDifference(want, got) {
  const n = Math.max(want.length, got.length);
  for (let i = 0; i < n; i += 1) {
    if (json(want[i]) !== json(got[i])) return `event ${i}: recorded ${json(want[i]) ?? '(none)'}, now ${json(got[i]) ?? '(none)'}`;
  }
  return '';
}

// ---------------------------------------------------------------------------
// 0. The rules of the helper
// ---------------------------------------------------------------------------

console.log("check-lend-flow: 0. the rules of the helper's stand-in React and loader, on which the record rests");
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

console.log('\ncheck-lend-flow: 1. every scenario as recorded before the flow was separated');
const RECORD = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')).scenarios;
const NOW = await tracesOf();
check('the record and the scenarios name the same scenarios', json(Object.keys(RECORD)) === json(Object.keys(NOW)),
  `record ${Object.keys(RECORD).length}, scenarios ${Object.keys(NOW).length}`);
for (const [name, want] of Object.entries(RECORD)) {
  const got = NOW[name] ?? [];
  check(`as recorded: ${name}`, firstDifference(want, got) === '', firstDifference(want, got));
}
{
  // The record holds an unhandled rejection only where the old handlers let a throwing device prompt escape.
  const unhandled = Object.entries(RECORD).filter(([, t]) => t.some((e) => e[0] === 'unhandled rejection')).map(([name]) => name);
  check('the record holds an unhandled rejection in exactly the three scenarios where the device prompt throws',
    json(unhandled.sort()) === json([...EXPECTED_UNHANDLED].sort()), json(unhandled));
}

// ---------------------------------------------------------------------------
// 2. The helper's own rules, the world's values, and mutants of the screen's files
// ---------------------------------------------------------------------------

console.log("\ncheck-lend-flow: 2. the helper's rules; the world's values kept apart; mutants of the screen's files caught by the record");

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

check("the helper compiles the screen's own files and no other: the screen, its hook, its flow and its summary sentences",
  json(screenFilesLoaded().sort()) === json([SCREEN_FILE, FLOW_FILE, HOOK_FILE, SUMMARY_FILE].sort()), json(screenFilesLoaded()));
{
  /** The first event of a scenario run with `line` put first in the hook's file. */
  const firstEventWith = async (line) => (await runScenario(scenarios()['regular: Back'], { overlay: { [HOOK_FILE]: `${line}\n${readApp(HOOK_FILE)}` } }))[0];
  const noStandIn = await firstEventWith("import { readPhrase } from '../../wallet/storage';");
  check('the helper refuses an import it has no stand-in for (the key vault, imported by the hook)',
    noStandIn[0] === 'error' && /no stand-in for the module src\/wallet\/storage\.ts/.test(noStandIn[1]), json(noStandIn));
  const noName = await firstEventWith("import { notAFunctionOfLending } from '../../wallet/lending';");
  check('the helper refuses a name its stand-in does not have',
    noName[0] === 'error' && /has no notAFunctionOfLending/.test(noName[1]), json(noName));
  const nowhere = await firstEventWith("import { x } from '../../wallet/no-such-module';");
  check('the helper refuses an import that does not resolve', nowhere[0] === 'error' && /does not resolve/.test(nowhere[1]), json(nowhere));
}
{
  // React Native renders a state set made after an await on a later task, so
  // two sets with only microtasks between them land in one render, and a
  // task between them gives two. The record holds the render counts, so the
  // second is a difference and the first is not.
  const SETS = '        setSentNetwork(caip2);\n        setResult(sent);';
  const withHop = (hop) => applyPairs(HOOK_FILE, readApp(HOOK_FILE), [[SETS, `        setSentNetwork(caip2);\n        await ${hop};\n        setResult(sent);`]]).text;
  const micro = withHop('Promise.resolve()');
  const macro = withHop('new Promise((r) => setImmediate(r))');
  const SUCCESS = 'regular: success, the receipt read, then the explorer and Done';
  const microDiffs = micro === null ? ['mutant not built'] : await differing({ [HOOK_FILE]: micro }, [SUCCESS]);
  check("the helper's rule: a set after one more microtask lands in the same render (no difference)", microDiffs.length === 0, microDiffs[0]);
  const macroDiffs = macro === null ? [] : await differing({ [HOOK_FILE]: macro }, [SUCCESS]);
  check("the helper's rule: a set after another task is another render (a difference)", macroDiffs.length > 0, macro === null ? 'mutant not built' : 'no difference');
}
{
  // The values of the world that a step could pass in place of one another (the two owners, the smart account, the
  // token, the pool, the endpoints, the networks, the amounts) are distinct in every world the scenarios make, so a
  // swap of one for another shows in the record.
  const problems = scenarioConfusableProblems(LEND_WORLD_RULE, scenarios());
  check("the world's confusable values are distinct in every scenario (LEND_WORLD_RULE)", problems.length === 0, problems.slice(0, 5).join('; '));
}

const REGULAR_SUCCESS = 'regular: success, the receipt read, then the explorer and Done';
const SMART_SUCCESS = 'smart: success, the receipt found, then the explorer and Done';
const APPROVE_SUCCESS = 'approve then supply: success, then Done';

// What each step is handed, in the screen's own files.
await screenMutant('the paying account handed to the flow the other way round (the smart account when its switch is off)',
  SCREEN_FILE, [["source: aaActive ? 'smart' : 'regular',", "source: aaActive ? 'regular' : 'smart',"]], [REGULAR_SUCCESS, 'smart: success, sponsored']);
await screenMutant('the paying account always the regular account',
  SCREEN_FILE, [["source: aaActive ? 'smart' : 'regular',", "source: 'regular',"]], ['smart: success, sponsored']);
await screenMutant('the smart-account confirm calling the operation outside the pre-prompt guard',
  SCREEN_FILE, [['const onAaSend = () => void prePrompt.guard.run((step) => aaSendGuarded(step));', 'const onAaSend = () => void aaSendGuarded(() => {});']], ['smart: the prompt refused']);
// The screen's presenter, as written in the screen.
const PRESENTER = 'present: (title, detail) => Alert.alert(title, detail),';
const PRESENTER_NO_DETAIL = PRESENTER.replace('(title, detail) =>', '(title) =>').replace('(title, detail),', "(title, ''),");
await screenMutant('the presenter dropping the detail of a message', SCREEN_FILE, [[PRESENTER, PRESENTER_NO_DETAIL]], ['regular: the prompt refused']);
await screenMutant("the smart account's kind not handed to the flow",
  SCREEN_FILE, [['    aaType,\n    aaConfigured,\n', '    aaType: null,\n    aaConfigured,\n']], ['smart: success, sponsored']);
await screenMutant("the network the transaction was sent on taken from the wallet's key chain id",
  HOOK_FILE, [['        const sent = outcome.result;\n        setSentNetwork(caip2);', '        const sent = outcome.result;\n        setSentNetwork(EVM_CHAIN_ID);']], [REGULAR_SUCCESS]);
await screenMutant('the address the approval was prepared for forgotten before it is signed (the signature asked with no expected address)',
  HOOK_FILE, [['    const approval = plan.approval;\n    const outcome = await approveExactly(', '    const approval = plan.approval;\n    preparedFrom.current = null;\n    const outcome = await approveExactly(']], [APPROVE_SUCCESS]);
await screenMutant('the allowance waited for on another account (the smart account)',
  HOOK_FILE, [['        action: plan.action,\n        quotedUrl,\n        owner: account.address,', "        action: plan.action,\n        quotedUrl,\n        owner: '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',"]], [APPROVE_SUCCESS]);
await screenMutant("the spending limits of the smart account given the network of the wallet's key instead of the active network",
  HOOK_FILE, [['        nodeUrl: url,\n        caip2,', '        nodeUrl: url,\n        caip2: EVM_CHAIN_ID,']], ['smart: the spending limit refuses']);
await screenMutant('the smart-account operation prepared without the set-up the screen read',
  HOOK_FILE, [['accountType: aaType, configured: aaConfigured }', 'accountType: aaType, configured: !aaConfigured }']], ['smart: success, sponsored']);
await screenMutant('the position after a smart-account operation read through the regular node instead of the session',
  HOOK_FILE, [['          () => bundle.node,\n', "          () => evmHttpTransport(url ?? ''),\n"]], [SMART_SUCCESS]);
await screenMutant('the receipt of the supply waited for under another value than its transaction id',
  HOOK_FILE, [['waitForTransactionReceipt(node, sent.txid)', 'waitForTransactionReceipt(node, sent.explorerUrl ?? sent.txid)']], [REGULAR_SUCCESS]);
await screenMutant('an outcome mapped to another phase in the hook: an approval not in place in time leaves the review standing',
  HOOK_FILE, [["backToForm(t('lend.approve.notTaken', { hash: outcome.txid }), AFTER.approve['not-confirmed']);", "backToForm(t('lend.approve.notTaken', { hash: outcome.txid }), 'approve');"]], ['approve: the allowance not confirmed in time']);
await screenMutant("a phase of the flow's table changed: the smart-account signature shown on the confirm instead of the sending view",
  FLOW_FILE, [["    signing: 'aa-sending',", "    signing: 'aa-confirm',"]], ['smart: success, sponsored']);
await screenMutant("a phase of the flow's table changed: a failed send of the regular account returns to the form",
  FLOW_FILE, [["    sent: 'success',\n    failed: 'confirm',", "    sent: 'success',\n    failed: 'form',"]], ['regular: the send fails']);
await screenMutant('the notice after the approval dropped',
  HOOK_FILE, [["        setNotice(t('lend.approve.notice'));\n", '']], [APPROVE_SUCCESS]);
// The approval's device prompt asked of the Spanish table while the app is in English: the hook asks for the entry
// either of the English table or of the table of the app's language; the way found exactly once is changed.
const APPROVE_PROMPT_ENTRY = "'lend.prompt.approve', { amount: formatLending(approval.amount, deployment), symbol: approval.symbol })";
const approvePromptAsked = [`translateIn('en', ${APPROVE_PROMPT_ENTRY}`, `t(${APPROVE_PROMPT_ENTRY}`].filter((way) => readApp(HOOK_FILE).split(way).length === 2);
await screenMutant("the approval's device prompt asked of the Spanish table while the app is in English",
  HOOK_FILE, [[approvePromptAsked.length === 1 ? approvePromptAsked[0] : 'the approval prompt, asked in one known way', `translateIn('es', ${APPROVE_PROMPT_ENTRY}`]],
  ['approve: the prompt refused']);
await screenMutant("the smart-account device prompt worded otherwise",
  HOOK_FILE, [["requireLocalAuth(t('prompt.lend.fromSmart', { action: lendingActionLabel(plan) }))", 'requireLocalAuth(lendingActionLabel(plan))']], ['smart: the prompt refused']);
await screenMutant("the regular account's device prompt worded otherwise",
  HOOK_FILE, [['requireLocalAuth: () => requireLocalAuth(lendingActionLabel(plan)),', 'requireLocalAuth: () => requireLocalAuth(`${lendingActionLabel(plan)}.`),']], ['regular: the prompt refused']);
await screenMutant('the network check dropped from the preparation of the regular account',
  HOOK_FILE, [["    if (fresh.network.chainId !== caip2) throw new Error(t('lend.refusal.networkChanged'));\n", '']], ['regular: the network changed while the screen was open']);
await screenMutant('the allowance poll accepting the endpoint of another network',
  HOOK_FILE, [['    if (!ep || ep.url === null || ep.network.chainId !== caip2) throw', '    if (!ep || ep.url === null) throw']], ['approve: the network changed while waiting for the allowance']);
await screenMutant('a missing smart-account session said as another refusal',
  HOOK_FILE, [["backToForm(errorLine(new LendingRefusal(t('lend.smart.expired'))), AFTER.review['no-session']);", "backToForm(errorLine(new LendingRefusal(t('lend.approve.notInPlace'))), AFTER.review['no-session']);"]], ['smart: the session cannot be set up, then Review']);
await screenMutant('an allowance still short when quoted again not said as a refusal',
  HOOK_FILE, [["        showError(new LendingRefusal(t('lend.approve.notInPlace')));\n", '']], ['approve: the allowance still short when quoted again']);
// The presenter: every message goes through the one the screen hands over.
await screenMutant('a message presented with another title (the endpoint change)',
  HOOK_FILE, [["      case 'endpoint-changed':\n        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);\n        backToForm(t('lend.reviewAgain'), AFTER.send['endpoint-changed']);",
    "      case 'endpoint-changed':\n        present(tx('Not sent'), outcome.message);\n        backToForm(t('lend.reviewAgain'), AFTER.send['endpoint-changed']);"]], ['regular: the endpoint changed before the withdrawal']);
// The review object: what a review shows comes from the one object the hook hands over.
const REVIEW = 'const review = { plan, eoaQuote, aaQuote, quotedUrl, notice };';
for (const [what, to, name] of [
  ['the endpoint of the review object (the previews and the risk warnings)', 'const review = { plan, eoaQuote, aaQuote, quotedUrl: null, notice };', REGULAR_SUCCESS],
  ['the fee of the review object', 'const review = { plan, eoaQuote: eoaQuote && { ...eoaQuote, fee: eoaQuote.fee + 1n }, aaQuote, quotedUrl, notice };', 'regular: Back'],
  ['what leaves in the approval, in the review object', 'const review = { plan: plan && plan.approval ? { ...plan, approval: { ...plan.approval, amount: plan.approval.amount + 1n } } : plan, eoaQuote, aaQuote, quotedUrl, notice };', 'approve: Back'],
  ['the amount of the plan in the review object', 'const review = { plan: plan && { ...plan, quote: { ...plan.quote, amount: plan.quote.amount + 1n } }, eoaQuote, aaQuote, quotedUrl, notice };', 'regular: Back'],
  ['the notice of the review object', 'const review = { plan, eoaQuote, aaQuote, quotedUrl, notice: null };', APPROVE_SUCCESS],
  ['the smart-account quote of the review object (its fee)', 'const review = { plan, eoaQuote, aaQuote: aaQuote && { ...aaQuote, fee: aaQuote.fee + 1n }, quotedUrl, notice };', 'smart: Back'],
]) {
  await screenMutant(`a value of the review object changed: ${what}`, HOOK_FILE, [[REVIEW, to]], [name]);
}
{
  // Every message the flow presents goes through the one presenter the screen hands over: the screen's presenter is
  // marked, every scenario is run, and every alert must carry the mark. The screen's one Alert.alert is that presenter.
  const MARKED = 'present: (title, detail) => Alert.alert(`‹presented› ${title}`, detail),';
  const presenterProblems = async (overlay) => {
    const out = [];
    for (const [name, scenario] of Object.entries(scenarios())) {
      const trace = await runScenario(scenario, { overlay });
      if (trace.some((e) => e[0] === 'error')) out.push(`${name}: did not run`);
      for (const e of trace) if (e[0] === 'call' && e[1] === 'Alert.alert' && !String(e[2][0]).startsWith('‹presented› ')) out.push(`${name}: ${json(e[2]).slice(0, 120)}`);
    }
    return out;
  };
  const marked = applyPairs(SCREEN_FILE, readApp(SCREEN_FILE), [[PRESENTER, MARKED]]);
  const alerts = Object.values(RECORD).flat().filter((e) => e[0] === 'call' && e[1] === 'Alert.alert').length;
  const problems = marked.text === null ? [marked.why] : await presenterProblems({ [SCREEN_FILE]: marked.text });
  check(`every message the flow presents goes through the one presenter the screen hands over (${alerts} alerts in the record, every one through it)`,
    alerts >= 20 && problems.length === 0, problems.slice(0, 3).join('; '));
  const screenAlerts = (readApp(SCREEN_FILE).match(/Alert\.alert\(/g) ?? []).length;
  check('the screen calls Alert.alert in one place, the presenter, and the hook and the flow not at all',
    screenAlerts === 1 && !/\bAlert\b/.test(readApp(HOOK_FILE)) && !/\bAlert\b/.test(readApp(FLOW_FILE)), `screen ${screenAlerts}`);
  // Mutant: the hook presents one message itself.
  const bypass = applyPairs(HOOK_FILE, readApp(HOOK_FILE), [
    ["import { useRef, useState } from 'react';", "import { useRef, useState } from 'react';\nimport { Alert } from 'react-native';"],
    ["        present(tx('Not approved'), outcome.message);", "        Alert.alert(tx('Not approved'), outcome.message);"],
  ]);
  const found = bypass.text === null ? [bypass.why] : await presenterProblems({ [SCREEN_FILE]: marked.text, [HOOK_FILE]: bypass.text });
  check('MUTANT (the hook presenting a message itself, past the presenter) is caught', bypass.text !== null && found.length > 0 && !found.some((f) => f.endsWith('did not run')), found[0] ?? 'every alert went through the presenter');
  // The view reads what a review shows from the one object.
  const screen = readApp(SCREEN_FILE);
  const hook = readApp(HOOK_FILE);
  check('the screen takes what a review shows from the one object the hook hands over (flow.review), and the hook hands those values over nowhere else',
    screen.includes('const { plan, eoaQuote, aaQuote, quotedUrl, notice } = flow.review;') &&
      !/\b(?:plan|eoaQuote|aaQuote|quotedUrl|notice),\n/.test(hook.slice(hook.indexOf('  return {\n    phase,'), hook.indexOf('export type LendFlowState'))));
}

// ---------------------------------------------------------------------------
// 3. Each step of lend-flow.ts with recording fakes
// ---------------------------------------------------------------------------

console.log('\ncheck-lend-flow: 3. each step of lend-flow.ts with recording fakes; mutants of lend-flow.ts');

// Distinct values for every argument a step could pass in place of another: the owner of the moment and the
// address a transaction was prepared for; the smart account; the active network and the id the wallet's EVM key
// is kept under; the endpoint the quote was prepared through, the node's, the session's and a failover's; the
// token, the spender and the amount of an approval; the token and amount leaving the account.
const OWNER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const PREPARED = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
const SMART = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const TOKEN = '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d';
const SPENDER = '0xBfC91D59fdAA134A4ED45f7B584cAf96D7792Eff';
const OUT_TOKEN = '0x8d09a4502Cc8Cf1547aD300E066060D043f6982D';
const CAIP2 = 'eip155:421614';
const KEY_CHAIN = 'eip155:1';
const QUOTED_URL = 'https://quoted.example/rpc';
const NODE_URL = 'https://node.example/rpc';
const BUNDLE_URL = 'https://bundle.example/rpc';
const FAILOVER_URL = 'https://failover.example/rpc';
const EXPLORER = 'https://explorer.example/tx/';
const AA_TYPE = 'kernel-v3.3';
const APPROVAL = Object.freeze({ token: TOKEN, spender: SPENDER, amount: 1_234_567n, symbol: 'USDC' });
const ACTION = Object.freeze({ kind: 'supply', amount: 1_234_567n });
const OUTFLOW = Object.freeze({ token: OUT_TOKEN, amount: 7_654_321n });
const EOA_QUOTE = Object.freeze({ simulation: Object.freeze({ ok: true }), fee: 21n, to: SPENDER });
const FAILED_QUOTE = Object.freeze({ simulation: Object.freeze({ ok: false, reason: 'execution reverted: 51' }), fee: 21n, to: SPENDER });
const AA_QUOTE = Object.freeze({ prepared: 'aa', accountType: AA_TYPE, deployed: true });
const PLAN = Object.freeze({ tokenOutflow: OUTFLOW, action: ACTION });
const SIGNER = Object.freeze({ address: OWNER });
const BUNDLE = Object.freeze({ bundler: '#bundler', node: '#bundleNode', accountType: AA_TYPE });
const START_EP = Object.freeze({ url: NODE_URL, network: { chainId: CAIP2 } });
const FAILOVER_EP = Object.freeze({ url: FAILOVER_URL, network: { chainId: CAIP2 } });
const REFUSED = { ok: false, message: 'Authentication failed.' };
const SIGN_NAMES = ['signWith', 'sendEvm', 'sendAa'];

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
  const syncFx = (name, fallback) => (...args) => {
    log.push([name, ...args]);
    return Object.hasOwn(answers, name) ? answers[name] : fallback;
  };
  const effects = {
    endpointProblem: fx('endpointProblem', null),
    requireLocalAuth: fx('requireLocalAuth', { ok: true, gated: true }),
    signWith: async (chainId, expectAddress, withSigner) => {
      log.push(['signWith', chainId, expectAddress]);
      if (answers.signWith instanceof Error) throw answers.signWith;
      return withSigner(SIGNER);
    },
    sendEvm: fx('sendEvm', { txid: '0xsent' }),
    sendAa: fx('sendAa', { userOpHash: '0xop' }),
    waitForAllowance: fx('waitForAllowance', true),
    allowancePollUrl: async () => NODE_URL,
    onPollError: () => {},
    quoteEoa: fx('quoteEoa', 'main'),
    currentEndpoint: fx('currentEndpoint', START_EP),
    prepareVia: async (start, operation) => {
      log.push(['prepareVia', start.url]);
      // The failover moved to another endpoint: the preparation must run, and be kept, with that one.
      return { value: await operation(FAILOVER_EP), url: FAILOVER_EP.url };
    },
    transportFor: syncFx('transportFor', '#node'),
    planLending: fx('planLending', PLAN),
    prepareLendingSend: fx('prepareLendingSend', { step: 'main', quote: EOA_QUOTE }),
    bundle: syncFx('bundle', BUNDLE),
    resolveAaSender: fx('resolveAaSender', SMART),
    markPreparedFrom: syncFx('markPreparedFrom', undefined),
    prepareLendingAa: fx('prepareLendingAa', AA_QUOTE),
    checkAaQuoteBeforeApproval: fx('checkAaQuoteBeforeApproval', undefined),
    spendingGateForQuote: fx('spendingGateForQuote', true),
    afterDeviceApproval: fx('afterDeviceApproval', undefined),
  };
  const progress = (p) => log.push([`progress:${p.kind}`, ...(p.txid ? [p.txid] : [])]);
  const step = (stage) => log.push([`step:${stage}`]);
  const names = () => log.map((e) => e[0]);
  const call = (name) => log.find((e) => e[0] === name);
  return { log, effects, progress, step, names, call };
}

const REVIEW_INPUT = Object.freeze({ source: 'regular', owner: OWNER, caip2: CAIP2, action: ACTION, accountType: AA_TYPE, configured: true });
const APPROVE_INPUT = Object.freeze({
  eoaQuote: EOA_QUOTE, approval: APPROVAL, action: ACTION, quotedUrl: QUOTED_URL, owner: OWNER, chainId: KEY_CHAIN, explorerTxBase: EXPLORER, preparedFrom: () => PREPARED,
});
const SEND_INPUT = Object.freeze({
  eoaQuote: EOA_QUOTE, plan: PLAN, quotedUrl: QUOTED_URL, owner: OWNER, caip2: CAIP2, chainId: KEY_CHAIN, explorerTxBase: EXPLORER, preparedFrom: () => PREPARED,
});
const SMART_INPUT = Object.freeze({
  bundle: BUNDLE, bundleUrl: BUNDLE_URL, aaQuote: AA_QUOTE, plan: PLAN, owner: OWNER, nodeUrl: NODE_URL, caip2: CAIP2, chainId: KEY_CHAIN, preparedFrom: () => PREPARED,
});
const none = (f, list) => list.every((n) => !f.names().includes(n));
const flowsTo = (f, list) => json(f.names()) === json(list);

/** The rows of section 3 for a module with lend-flow.ts's exports, as [name, ok, detail]. */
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

  // The form's "Review", for each paying account.
  await run('review', async () => {
    let f = fakes({});
    let out = await flow.reviewLending({ ...REVIEW_INPUT, source: 'smart' }, f.effects, f.progress);
    row('review (smart account): the session, the smart account resolved for the owner, the plan for the smart account, the owner marked, one operation prepared for the owner, and no regular quote',
      out.kind === 'smart-ready' && out.plan === PLAN && out.aaQuote === AA_QUOTE &&
        flowsTo(f, ['progress:preparing', 'bundle', 'resolveAaSender', 'planLending', 'markPreparedFrom', 'prepareLendingAa']),
      json(f.names()));
    const resolved = f.call('resolveAaSender');
    const planned = f.call('planLending');
    const prepared = f.call('prepareLendingAa');
    row("review (smart account): each is handed the session, the owner, the smart account, the active network, the action, and the account's kind and set-up as the screen read them",
      resolved?.[1] === BUNDLE && resolved?.[2] === OWNER &&
        planned?.[1] === BUNDLE.node && planned?.[2] === CAIP2 && planned?.[3] === SMART && planned?.[4] === ACTION &&
        f.call('markPreparedFrom')?.[1] === OWNER && prepared?.[1] === BUNDLE && prepared?.[2] === OWNER && prepared?.[3] === PLAN &&
        prepared?.[4] === AA_TYPE && prepared?.[5] === true,
      jsonBig([resolved, planned, f.call('markPreparedFrom'), prepared]));
    f = fakes({});
    await flow.reviewLending({ ...REVIEW_INPUT, source: 'smart', accountType: null, configured: false }, f.effects, f.progress);
    row("review (smart account): an account kind not read and a network not set up are handed on as they are",
      f.call('prepareLendingAa')?.[4] === null && f.call('prepareLendingAa')?.[5] === false, jsonBig(f.call('prepareLendingAa')?.slice(4)));
    f = fakes({});
    out = await flow.reviewLending(REVIEW_INPUT, f.effects, f.progress);
    row('review (regular account): only the regular quote, of the action, and nothing of the smart account',
      out.kind === 'main-ready' && flowsTo(f, ['progress:preparing', 'quoteEoa']) && f.call('quoteEoa')?.[1] === ACTION, json(f.names()));
    f = fakes({ quoteEoa: 'approve' });
    out = await flow.reviewLending(REVIEW_INPUT, f.effects, f.progress);
    row('review (regular account): a quote that is the approval leads to the approval', out.kind === 'approval-ready', json(out));
    f = fakes({ bundle: null });
    out = await flow.reviewLending({ ...REVIEW_INPUT, source: 'smart' }, f.effects, f.progress);
    row('review (smart account): no session: nothing resolved, planned or prepared, and no regular quote',
      out.kind === 'no-session' && none(f, ['resolveAaSender', 'planLending', 'prepareLendingAa', 'quoteEoa']), json(f.names()));
    f = fakes({ prepareLendingAa: new Error('bundler refused') });
    out = await flow.reviewLending({ ...REVIEW_INPUT, source: 'smart' }, f.effects, f.progress);
    row("review (smart account): a failed preparation is the smart account's failure", out.kind === 'smart-failed' && out.error.message === 'bundler refused', json(out));
    f = fakes({ quoteEoa: new Error('node down') });
    out = await flow.reviewLending(REVIEW_INPUT, f.effects, f.progress);
    row("review (regular account): a failed quote is the regular account's failure", out.kind === 'failed' && out.error.message === 'node down', json(out));
  });

  // The quote on the regular account.
  await run('quote', async () => {
    const f = fakes({});
    const out = await flow.quoteRegular({ owner: OWNER, caip2: CAIP2, action: ACTION }, f.effects);
    row('quote (regular account): the endpoint of now, then the plan and the quote through the endpoint the failover gives, for the owner, the active network and the action',
      flowsTo(f, ['currentEndpoint', 'prepareVia', 'transportFor', 'planLending', 'prepareLendingSend']) &&
        f.call('prepareVia')[1] === NODE_URL && f.call('transportFor')[1] === FAILOVER_URL &&
        f.call('planLending')[1] === '#node' && f.call('planLending')[2] === CAIP2 && f.call('planLending')[3] === OWNER && f.call('planLending')[4] === ACTION &&
        f.call('prepareLendingSend')[1] === FAILOVER_URL && f.call('prepareLendingSend')[2] === OWNER && f.call('prepareLendingSend')[3] === PLAN,
      jsonBig(f.log));
    row('quote (regular account): what is kept is the plan, its quote, its step and the endpoint it was prepared through',
      out.plan === PLAN && out.quote === EOA_QUOTE && out.step === 'main' && out.url === FAILOVER_URL, jsonBig(out));
  });

  // The exact approval.
  await run('approval', async () => {
    let f = fakes({});
    let out = await flow.approveExactly(APPROVE_INPUT, f.effects, f.progress);
    row('approval: the endpoint check, the device prompt, then the signature and the send; then the wait and the action quoted again',
      out.kind === 'main-ready' &&
        flowsTo(f, ['endpointProblem', 'requireLocalAuth', 'progress:signing', 'signWith', 'sendEvm', 'progress:broadcast', 'waitForAllowance', 'quoteEoa']),
      json(f.names()));
    const signed = f.call('signWith');
    const sent = f.call('sendEvm');
    row("approval: signed by the key of the address it was prepared for, under the id of the wallet's key, sent through the endpoint it was prepared through",
      signed?.[1] === KEY_CHAIN && signed?.[2] === PREPARED && sent?.[1] === QUOTED_URL && sent?.[2] === SIGNER && sent?.[3] === EOA_QUOTE && sent?.[4] === EXPLORER &&
        f.call('endpointProblem')?.[1] === QUOTED_URL,
      json([signed, sent?.slice(0, 2)]));
    const waited = f.call('waitForAllowance');
    row('approval: the wait is for the exact allowance of the approved token to its spender, owned by the owner, polled through the endpoint of the moment',
      waited?.[1] === f.effects.allowancePollUrl && waited?.[2] === TOKEN && waited?.[3] === OWNER && waited?.[4] === SPENDER && waited?.[5] === APPROVAL.amount &&
        waited?.[6]?.onPollError === f.effects.onPollError && f.call('quoteEoa')?.[1] === ACTION,
      jsonBig(waited?.slice(2)));
    row('approval: the broadcast is reported with its transaction id', f.log.some((e) => e[0] === 'progress:broadcast' && e[1] === '0xsent'), json(f.names()));
    f = fakes({});
    await flow.approveExactly({ ...APPROVE_INPUT, preparedFrom: () => null }, f.effects, f.progress);
    row("approval: with no address recorded for the preparation, the signature is asked with an empty expected address (''), not the owner's",
      f.call('signWith')?.[2] === '', json(f.call('signWith') ?? null));
    f = fakes({ endpointProblem: 'The endpoint changed.' });
    out = await flow.approveExactly(APPROVE_INPUT, f.effects, f.progress);
    row('approval: the endpoint changed: nothing prompted, signed or sent', out.kind === 'endpoint-changed' && out.message === 'The endpoint changed.' && none(f, ['requireLocalAuth', ...SIGN_NAMES]), json(f.names()));
    f = fakes({});
    out = await flow.approveExactly({ ...APPROVE_INPUT, eoaQuote: FAILED_QUOTE }, f.effects, f.progress);
    row('approval: a failed pre-flight simulation, after the endpoint check: nothing prompted, signed or sent',
      out.kind === 'simulation-failed' && out.reason === 'execution reverted: 51' && flowsTo(f, ['endpointProblem']), json(f.names()));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.approveExactly(APPROVE_INPUT, f.effects, f.progress);
    row('approval: the prompt refused: nothing signed or sent', out.kind === 'not-approved' && out.message === REFUSED.message && none(f, ['progress:signing', ...SIGN_NAMES]), json(f.names()));
    f = fakes({ waitForAllowance: false });
    out = await flow.approveExactly(APPROVE_INPUT, f.effects, f.progress);
    row('approval: an allowance not confirmed in time is never treated as given: the action is not quoted again',
      out.kind === 'not-confirmed' && out.txid === '0xsent' && none(f, ['quoteEoa']), json(f.names()));
    f = fakes({ quoteEoa: 'approve' });
    out = await flow.approveExactly(APPROVE_INPUT, f.effects, f.progress);
    row('approval: a quote after the wait that is still the approval is "not in place", and nothing further is sent',
      out.kind === 'not-in-place' && f.names().filter((n) => n === 'sendEvm').length === 1, json(f.names()));
    f = fakes({ quoteEoa: new Error('node down') });
    out = await flow.approveExactly(APPROVE_INPUT, f.effects, f.progress);
    row('approval: a quote after the wait that fails is a failure', out.kind === 'failed' && out.error.message === 'node down', json(out));
    f = fakes({ signWith: new Error('key unavailable') });
    out = await flow.approveExactly(APPROVE_INPUT, f.effects, f.progress);
    row('approval: a failed signature is a failure and nothing is sent', out.kind === 'failed' && none(f, ['sendEvm', 'waitForAllowance']), json(f.names()));
    f = fakes({ requireLocalAuth: new Error('prompt unavailable') });
    const thrown = await flow.approveExactly(APPROVE_INPUT, f.effects, f.progress).then(() => null, (e) => e);
    row('approval: a device prompt that throws rejects the step, nothing signed (the record holds the old handler doing the same)',
      thrown instanceof Error && thrown.message === 'prompt unavailable' && none(f, SIGN_NAMES), json(f.names()));
  });

  // The supply or withdrawal on the regular account.
  await run('send', async () => {
    let f = fakes({});
    let out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: the endpoint check, the spending limits, the device prompt, then the signature and the send',
      out.kind === 'sent' && out.result?.txid === '0xsent' && flowsTo(f, ['endpointProblem', 'spendingGateForQuote', 'requireLocalAuth', 'progress:signing', 'signWith', 'sendEvm']),
      json(f.names()));
    const gate = f.call('spendingGateForQuote')?.[1];
    row('send: the spending limits are asked about the prepared transaction on the active network, for the owner and the address it was prepared for, the token leaving counted',
      gate?.chain === CAIP2 && gate?.owner === OWNER && gate?.from === PREPARED && gate?.quote === EOA_QUOTE && gate?.url === QUOTED_URL &&
        json(gate?.quoteOutflows?.map((o) => [o.token, String(o.amount)])) === json([[OUT_TOKEN, String(OUTFLOW.amount)]]),
      jsonBig(gate));
    const signed = f.call('signWith');
    const sent = f.call('sendEvm');
    row("send: signed by the key of the address it was prepared for, under the id of the wallet's key, sent through the endpoint it was prepared through",
      signed?.[1] === KEY_CHAIN && signed?.[2] === PREPARED && sent?.[1] === QUOTED_URL && sent?.[2] === SIGNER && sent?.[3] === EOA_QUOTE && sent?.[4] === EXPLORER &&
        f.call('endpointProblem')?.[1] === QUOTED_URL,
      json([signed, sent?.slice(0, 2)]));
    f = fakes({});
    await flow.sendFromAccount({ ...SEND_INPUT, plan: { ...PLAN, tokenOutflow: null } }, f.effects, f.progress);
    row('send: no token leaving (a withdrawal): no token outflow given to the spending limits', f.call('spendingGateForQuote') && !('quoteOutflows' in f.call('spendingGateForQuote')[1]), json(f.names()));
    f = fakes({});
    await flow.sendFromAccount({ ...SEND_INPUT, preparedFrom: () => null }, f.effects, f.progress);
    row('send: with no address recorded for the preparation, the spending limits are asked for the owner as the sender',
      f.call('spendingGateForQuote')?.[1]?.from === OWNER, json(f.call('spendingGateForQuote')?.[1]?.from ?? null));
    row("send: with no address recorded for the preparation, the signature is asked with an empty expected address (''), not the owner's",
      f.call('signWith')?.[2] === '', json(f.call('signWith') ?? null));
    f = fakes({ endpointProblem: 'The endpoint changed.' });
    out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: the endpoint changed: no spending check, nothing prompted, signed or sent', out.kind === 'endpoint-changed' && flowsTo(f, ['endpointProblem']), json(f.names()));
    f = fakes({});
    out = await flow.sendFromAccount({ ...SEND_INPUT, eoaQuote: FAILED_QUOTE }, f.effects, f.progress);
    row('send: a failed pre-flight simulation, after the endpoint check: no spending check, nothing prompted, signed or sent',
      out.kind === 'simulation-failed' && out.reason === 'execution reverted: 51' && flowsTo(f, ['endpointProblem']), json(f.names()));
    f = fakes({ spendingGateForQuote: false });
    out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: over the spending limits: nothing prompted, signed or sent', out.kind === 'over-limit' && none(f, ['requireLocalAuth', ...SIGN_NAMES]), json(f.names()));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: the prompt refused: nothing signed or sent', out.kind === 'not-approved' && out.message === REFUSED.message && none(f, ['progress:signing', ...SIGN_NAMES]), json(f.names()));
    f = fakes({ signWith: new Error('key unavailable') });
    out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: a failed signature is a failure and nothing is sent', out.kind === 'failed' && none(f, ['sendEvm']), json(f.names()));
    f = fakes({ requireLocalAuth: new Error('prompt unavailable') });
    const thrown = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress).then(() => null, (e) => e);
    row('send: a device prompt that throws rejects the step, nothing signed (the record holds the old handler doing the same)',
      thrown instanceof Error && thrown.message === 'prompt unavailable' && none(f, SIGN_NAMES), json(f.names()));
  });

  // The whole plan as one smart-account operation.
  await run('smart', async () => {
    let f = fakes({});
    let out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the endpoint of the session, the fee floor, "final", the spending limits, the device prompt, "approved", then the signature and the submission',
      out.kind === 'submitted' && out.userOpHash === '0xop' &&
        flowsTo(f, ['endpointProblem', 'checkAaQuoteBeforeApproval', 'step:final', 'spendingGateForQuote', 'requireLocalAuth', 'afterDeviceApproval', 'progress:signing', 'signWith', 'sendAa']),
      json(f.names()));
    const submitted = f.call('sendAa');
    row("smart: the fee floor is checked with the session's bundler and the quote; the submission is a 'lending' operation of the session, signed by the owner key it was prepared for",
      f.call('checkAaQuoteBeforeApproval')?.[1] === BUNDLE.bundler && f.call('checkAaQuoteBeforeApproval')?.[2] === AA_QUOTE &&
        submitted?.[1] === BUNDLE && submitted?.[2] === SIGNER && submitted?.[3] === AA_QUOTE && json(submitted?.[4]) === json({ kind: 'lending' }) &&
        f.call('signWith')?.[1] === KEY_CHAIN && f.call('signWith')?.[2] === PREPARED && f.call('afterDeviceApproval')?.[1] === f.step,
      json([f.call('signWith'), submitted?.[4]]));
    const gate = f.call('spendingGateForQuote')?.[1];
    row("smart: the endpoint check and the spending limits are given the endpoint of the session, not the node's; the limits are asked on the active network for the owner account as owner and sender, the token leaving counted",
      f.call('endpointProblem')?.[1] === BUNDLE_URL && gate?.url === BUNDLE_URL && gate?.chain === CAIP2 && gate?.owner === OWNER && gate?.from === OWNER &&
        gate?.quote === AA_QUOTE && json(gate?.quoteOutflows?.map((o) => [o.token, String(o.amount)])) === json([[OUT_TOKEN, String(OUTFLOW.amount)]]),
      jsonBig(gate));
    // afterDeviceApproval resolves only when the screen has drawn the "approved" line: nothing may be signed before.
    let release;
    f = fakes({ afterDeviceApproval: () => new Promise((r) => { release = r; }) });
    const pending = flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
    const beforeRelease = f.names().includes('signWith') || f.names().includes('progress:signing');
    if (release) release();
    out = await pending;
    row('smart: nothing is signed, and the screen does not move on, until the "approved" stage has been drawn (afterDeviceApproval awaited)',
      typeof release === 'function' && !beforeRelease && out.kind === 'submitted', json(f.names()));
    f = fakes({});
    await flow.sendFromSmartAccount({ ...SMART_INPUT, preparedFrom: () => null }, f.effects, f.step, f.progress);
    row("smart: with no address recorded for the preparation, the signature is asked with an empty expected address (''), not the owner's",
      f.call('signWith')?.[2] === '', json(f.call('signWith') ?? null));
    f = fakes({});
    out = await flow.sendFromSmartAccount({ ...SMART_INPUT, bundleUrl: null }, f.effects, f.step, f.progress);
    row("smart: with no session endpoint, the endpoint check is not asked and the spending limits are given the node's endpoint",
      out.kind === 'submitted' && none(f, ['endpointProblem']) && f.call('spendingGateForQuote')?.[1]?.url === NODE_URL, json(f.names()));
    f = fakes({});
    await flow.sendFromSmartAccount({ ...SMART_INPUT, plan: { ...PLAN, tokenOutflow: null } }, f.effects, f.step, f.progress);
    row('smart: no token leaving (a withdrawal): no token outflow given to the spending limits', f.call('spendingGateForQuote') && !('quoteOutflows' in f.call('spendingGateForQuote')[1]), json(f.names()));
    f = fakes({ endpointProblem: 'The endpoint changed.' });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the endpoint changed: no fee floor, nothing prompted, signed or sent',
      out.kind === 'endpoint-changed' && none(f, ['checkAaQuoteBeforeApproval', 'step:final', 'spendingGateForQuote', 'requireLocalAuth', ...SIGN_NAMES]), json(f.names()));
    f = fakes({ checkAaQuoteBeforeApproval: new Error('fee floor rose') });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the fee floor rose: back before "final", the spending limits and the prompt',
      out.kind === 'floor-rose' && out.error.message === 'fee floor rose' && none(f, ['step:final', 'spendingGateForQuote', 'requireLocalAuth', ...SIGN_NAMES]), json(f.names()));
    f = fakes({ spendingGateForQuote: false });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: over the spending limits: nothing prompted, signed or sent', out.kind === 'over-limit' && none(f, ['requireLocalAuth', 'afterDeviceApproval', ...SIGN_NAMES]), json(f.names()));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the prompt refused: no "approved" stage, nothing signed or sent',
      out.kind === 'not-approved' && out.message === REFUSED.message && none(f, ['afterDeviceApproval', 'progress:signing', ...SIGN_NAMES]), json(f.names()));
    f = fakes({ signWith: new Error('key unavailable') });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: a failed signature is a failure and nothing is submitted', out.kind === 'failed' && none(f, ['sendAa']), json(f.names()));
    f = fakes({ requireLocalAuth: new Error('prompt unavailable') });
    const thrown = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress).then(() => null, (e) => e);
    row('smart: a device prompt that throws rejects the step, nothing signed (the record holds the old handler doing the same)',
      thrown instanceof Error && thrown.message === 'prompt unavailable' && none(f, ['afterDeviceApproval', ...SIGN_NAMES]), json(f.names()));
  });

  // The table.
  await run('table', async () => {
    const A = flow.LEND_PHASE_AFTER;
    row('the phase table: a review leads to its confirm, a signature to its sending view, a send to the success view, a return to the form through backToForm',
      A.back === 'form' && A.review['smart-ready'] === 'aa-confirm' && A.review['approval-ready'] === 'approve' && A.review['main-ready'] === 'confirm' &&
        A.review['no-session'] === 'form' && A.review['invalid-amount'] === null &&
        A.approve.signing === 'approving' && A.approve['main-ready'] === 'confirm' && A.approve['not-in-place'] === 'approve' && A.approve.failed === 'approve' &&
        A.send.signing === 'sending' && A.send.sent === 'success' && A.send.failed === 'confirm' &&
        A.smartSend.signing === 'aa-sending' && A.smartSend.submitted === 'success' && A.smartSend.failed === 'form',
      json(A));
  });
  return rows;
}

const FLOW = await import(pathToFileURL(join(APP_ROOT, FLOW_FILE)).href);
const REAL_ROWS = await stepRows(FLOW);
for (const [name, ok, detail] of REAL_ROWS) check(name, ok, detail);

const flowMutants = mutantLoader({ root: APP_ROOT, tag: 'lend-flow' });
/** A mutant of lend-flow.ts, caught when the row named `rowName` fails on it. */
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
// Each gate's order: a gate moved after the device prompt, the prompt removed, a refusal skipped.
await flowMutant('the spending limits moved after the device prompt in the send of the regular account', [
  ["  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };\n  const withinLimits", `  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };\n${AUTH}  const withinLimits`],
  [`  if (!withinLimits) return { kind: 'over-limit' };\n${AUTH}  progress({ kind: 'signing' });\n  try {\n    const sent`, "  if (!withinLimits) return { kind: 'over-limit' };\n  progress({ kind: 'signing' });\n  try {\n    const sent"],
], 'send: over the spending limits: nothing prompted, signed or sent');
await flowMutant('the device prompt removed from the send of the regular account', [
  [`  if (!withinLimits) return { kind: 'over-limit' };\n${AUTH}  progress({ kind: 'signing' });\n  try {\n    const sent`, "  if (!withinLimits) return { kind: 'over-limit' };\n  progress({ kind: 'signing' });\n  try {\n    const sent"],
], 'send: the prompt refused: nothing signed or sent');
await flowMutant('the endpoint check skipped in the send of the regular account', [
  ["  const changed = await endpointProblem(sendUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n", '  const changed = await endpointProblem(sendUrl);\n  void changed;\n'],
], 'send: the endpoint changed: no spending check, nothing prompted, signed or sent');
await flowMutant('a failed simulation not refused in the send of the regular account', [
  ["  const sendUrl = input.quotedUrl;\n  const changed = await endpointProblem(sendUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };\n",
    "  const sendUrl = input.quotedUrl;\n  const changed = await endpointProblem(sendUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n"],
], 'send: a failed pre-flight simulation, after the endpoint check: no spending check, nothing prompted, signed or sent');
await flowMutant('the endpoint check skipped in the approval', [
  ["  const changed = await endpointProblem(approveUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n", '  const changed = await endpointProblem(approveUrl);\n  void changed;\n'],
], 'approval: the endpoint changed: nothing prompted, signed or sent');
await flowMutant('the approval signed before the device prompt', [
  [`  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };\n${AUTH}  progress({ kind: 'signing' });\n  try {\n    const sent = await signWith(input.chainId, input.preparedFrom() ?? '', (signer) =>\n      sendEvm(approveUrl,`,
    `  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };\n  progress({ kind: 'signing' });\n  try {\n    const sent = await signWith(input.chainId, input.preparedFrom() ?? '', (signer) =>\n      sendEvm(approveUrl,`],
  ["    progress({ kind: 'broadcast', txid: sent.txid });\n", `    progress({ kind: 'broadcast', txid: sent.txid });\n  ${AUTH.replace('\n  if', '\n    if')}`],
], 'approval: the prompt refused: nothing signed or sent');
await flowMutant('a failed simulation not refused in the approval', [
  ["  if (changed) return { kind: 'endpoint-changed', message: changed };\n  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };\n  const auth",
    "  if (changed) return { kind: 'endpoint-changed', message: changed };\n  const auth"],
], 'approval: a failed pre-flight simulation, after the endpoint check: nothing prompted, signed or sent');
await flowMutant('an allowance not confirmed treated as given', [
  ["    if (!confirmed) return { kind: 'not-confirmed', txid: sent.txid };\n", '    void confirmed;\n'],
], 'approval: an allowance not confirmed in time is never treated as given: the action is not quoted again');
await flowMutant('a quote after the wait that is still the approval accepted', [
  ["    if (step !== 'main') return { kind: 'not-in-place' };\n", '    void step;\n'],
], 'approval: a quote after the wait that is still the approval is "not in place", and nothing further is sent');
await flowMutant('the spending limits moved after the device prompt in the smart-account operation', [
  ["  step('final');\n  const withinLimits", `  step('final');\n${AUTH}  const withinLimits`],
  [`  if (!withinLimits) return { kind: 'over-limit' };\n${AUTH}  await afterDeviceApproval(step);`, "  if (!withinLimits) return { kind: 'over-limit' };\n  await afterDeviceApproval(step);"],
], 'smart: over the spending limits: nothing prompted, signed or sent');
await flowMutant('the fee floor checked after the device prompt in the smart-account operation', [
  ["  try {\n    await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);\n  } catch (error) {\n    return { kind: 'floor-rose', error };\n  }\n  step('final');\n", "  step('final');\n"],
  ["  await afterDeviceApproval(step);\n", "  await afterDeviceApproval(step);\n  try {\n    await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);\n  } catch (error) {\n    return { kind: 'floor-rose', error };\n  }\n"],
], 'smart: the fee floor rose: back before "final", the spending limits and the prompt');
await flowMutant('the "final" stage dropped from the smart-account operation', [
  ["  step('final');\n", '  void step;\n'],
], 'smart: the endpoint of the session, the fee floor, "final", the spending limits, the device prompt, "approved", then the signature and the submission');
await flowMutant('a refused prompt ignored in the smart-account operation', [
  ["  if (!auth.ok) return { kind: 'not-approved', message: auth.message };\n  await afterDeviceApproval(step);", '  void auth;\n  await afterDeviceApproval(step);'],
], 'smart: the prompt refused: no "approved" stage, nothing signed or sent');
await flowMutant('the device prompt removed from the smart-account operation', [
  [`  if (!withinLimits) return { kind: 'over-limit' };\n${AUTH}  await afterDeviceApproval(step);`, "  if (!withinLimits) return { kind: 'over-limit' };\n  await afterDeviceApproval(step);"],
], 'smart: the prompt refused: no "approved" stage, nothing signed or sent');
await flowMutant('the "approved" stage not awaited', [
  ['  await afterDeviceApproval(step);', '  void afterDeviceApproval(step);'],
], 'smart: nothing is signed, and the screen does not move on, until the "approved" stage has been drawn (afterDeviceApproval awaited)');
await flowMutant('a missing smart-account session not refused before the review is prepared', [
  ["    if (!bundle) return { kind: 'no-session' };\n", "    if (bundle === undefined) return { kind: 'no-session' };\n"],
], 'review (smart account): no session: nothing resolved, planned or prepared, and no regular quote');
await flowMutant("the smart-account submission without the 'lending' kind", [
  ["sendAa(bundle, signer, aaQuote, { kind: 'lending' })", "sendAa(bundle, signer, aaQuote, { kind: 'other' } as never)"],
], "smart: the fee floor is checked with the session's bundler and the quote; the submission is a 'lending' operation of the session, signed by the owner key it was prepared for");

// Each passed argument swapped for its confusable twin.
const SIGN_APPROVAL = "    const sent = await signWith(input.chainId, input.preparedFrom() ?? '', (signer) =>\n      sendEvm(approveUrl,";
const SIGN_SEND = "    const sent = await signWith(input.chainId, input.preparedFrom() ?? '', (signer) =>\n      sendEvm(sendUrl,";
const SIGN_SMART = "    const { userOpHash } = await signWith(input.chainId, input.preparedFrom() ?? '', (signer) =>";
const SEND_GATE = '    chain: input.caip2,\n    owner: input.owner,\n    from: input.preparedFrom() ?? input.owner,\n    quote: eoaQuote,\n    url: sendUrl,\n';
const SMART_GATE = '    chain: input.caip2,\n    owner: input.owner,\n    from: input.owner,\n    quote: aaQuote,\n    url: bundleUrl ?? input.nodeUrl,\n';
const SMART_REVIEW_ROW = "review (smart account): each is handed the session, the owner, the smart account, the active network, the action, and the account's kind and set-up as the screen read them";
for (const [what, pairs, rowName] of [
  // The paying account.
  ['the review handed the other paying account (the smart path taken for the regular account)', [["  if (input.source === 'smart') {", "  if (input.source !== 'smart') {"]],
    'review (regular account): only the regular quote, of the action, and nothing of the smart account'],
  ['the review handed the other paying account (the regular path taken for the smart account)', [["  if (input.source === 'smart') {", "  if (input.source === 'regular' && false) {"]],
    'review (smart account): the session, the smart account resolved for the owner, the plan for the smart account, the owner marked, one operation prepared for the owner, and no regular quote'],
  // The other account.
  ['the smart-account plan made for the owner instead of the smart account', [['effects.planLending(bundle.node, input.caip2, sender, input.action)', 'effects.planLending(bundle.node, input.caip2, input.owner, input.action)']], SMART_REVIEW_ROW],
  ['the smart-account operation prepared for the smart account instead of its owner', [['effects.prepareLendingAa(bundle, input.owner, plan,', 'effects.prepareLendingAa(bundle, sender, plan,']], SMART_REVIEW_ROW],
  ['the owner marked as the smart account', [['effects.markPreparedFrom(input.owner);', 'effects.markPreparedFrom(sender);']], SMART_REVIEW_ROW],
  ["the smart account's set-up handed on as its opposite", [['input.accountType, input.configured)', 'input.accountType, !input.configured)']], SMART_REVIEW_ROW],
  ['the approval signed for the owner of the moment', [[SIGN_APPROVAL, SIGN_APPROVAL.replace("input.preparedFrom() ?? ''", 'input.owner')]],
    "approval: signed by the key of the address it was prepared for, under the id of the wallet's key, sent through the endpoint it was prepared through"],
  ['the approval signed for the owner when no address was recorded', [[SIGN_APPROVAL, SIGN_APPROVAL.replace("?? ''", '?? input.owner')]],
    "approval: with no address recorded for the preparation, the signature is asked with an empty expected address (''), not the owner's"],
  ['the allowance waited for on the address the approval was prepared for instead of the owner', [['approval.token, input.owner, approval.spender, approval.amount', "approval.token, input.preparedFrom() ?? '', approval.spender, approval.amount"]],
    'approval: the wait is for the exact allowance of the approved token to its spender, owned by the owner, polled through the endpoint of the moment'],
  ['the allowance waited for with the spender and the token swapped', [['approval.token, input.owner, approval.spender, approval.amount', 'approval.spender, input.owner, approval.token, approval.amount']],
    'approval: the wait is for the exact allowance of the approved token to its spender, owned by the owner, polled through the endpoint of the moment'],
  ['the spending limits of the send told the owner of the moment as the sender', [[SEND_GATE, SEND_GATE.replace('from: input.preparedFrom() ?? input.owner', 'from: input.owner')]],
    'send: the spending limits are asked about the prepared transaction on the active network, for the owner and the address it was prepared for, the token leaving counted'],
  ['the spending limits of the send told the address it was prepared for as the owner', [[SEND_GATE, SEND_GATE.replace('owner: input.owner,', "owner: input.preparedFrom() ?? '',")]],
    'send: the spending limits are asked about the prepared transaction on the active network, for the owner and the address it was prepared for, the token leaving counted'],
  ['the spending limits of the send told no sender when no address was recorded', [[SEND_GATE, SEND_GATE.replace('from: input.preparedFrom() ?? input.owner', "from: input.preparedFrom() ?? ''")]],
    'send: with no address recorded for the preparation, the spending limits are asked for the owner as the sender'],
  ['the send signed for the owner of the moment', [[SIGN_SEND, SIGN_SEND.replace("input.preparedFrom() ?? ''", 'input.owner')]],
    "send: signed by the key of the address it was prepared for, under the id of the wallet's key, sent through the endpoint it was prepared through"],
  ['the send signed for the owner when no address was recorded', [[SIGN_SEND, SIGN_SEND.replace("?? ''", '?? input.owner')]],
    "send: with no address recorded for the preparation, the signature is asked with an empty expected address (''), not the owner's"],
  ['the smart-account operation signed for the owner of the moment', [[SIGN_SMART, SIGN_SMART.replace("input.preparedFrom() ?? ''", 'input.owner')]],
    "smart: the fee floor is checked with the session's bundler and the quote; the submission is a 'lending' operation of the session, signed by the owner key it was prepared for"],
  ['the smart-account operation signed for the owner when no address was recorded', [[SIGN_SMART, SIGN_SMART.replace("?? ''", '?? input.owner')]],
    "smart: with no address recorded for the preparation, the signature is asked with an empty expected address (''), not the owner's"],
  ['the spending limits of the smart-account operation told the address it was prepared for as the sender', [[SMART_GATE, SMART_GATE.replace('from: input.owner,', 'from: input.preparedFrom() ?? input.owner,')]],
    "smart: the endpoint check and the spending limits are given the endpoint of the session, not the node's; the limits are asked on the active network for the owner account as owner and sender, the token leaving counted"],
  // The other network.
  ["the approval signed under the active network instead of the id of the wallet's key", [[SIGN_APPROVAL, SIGN_APPROVAL.replace('signWith(input.chainId,', "signWith('eip155:421614',")]],
    "approval: signed by the key of the address it was prepared for, under the id of the wallet's key, sent through the endpoint it was prepared through"],
  ["the spending limits of the send asked on the network of the wallet's key", [[SEND_GATE, SEND_GATE.replace('chain: input.caip2,', 'chain: input.chainId,')]],
    'send: the spending limits are asked about the prepared transaction on the active network, for the owner and the address it was prepared for, the token leaving counted'],
  ["the spending limits of the smart-account operation asked on the network of the wallet's key", [[SMART_GATE, SMART_GATE.replace('chain: input.caip2,', 'chain: input.chainId,')]],
    "smart: the endpoint check and the spending limits are given the endpoint of the session, not the node's; the limits are asked on the active network for the owner account as owner and sender, the token leaving counted"],
  ["the smart-account plan made on the network of the wallet's key", [['effects.planLending(bundle.node, input.caip2, sender,', "effects.planLending(bundle.node, 'eip155:1', sender,"]], SMART_REVIEW_ROW],
  ["the regular plan made on the network of the wallet's key", [['effects.planLending(effects.transportFor(ep.url), input.caip2, input.owner, input.action)', "effects.planLending(effects.transportFor(ep.url), 'eip155:1', input.owner, input.action)"]],
    'quote (regular account): the endpoint of now, then the plan and the quote through the endpoint the failover gives, for the owner, the active network and the action'],
  // The other endpoint.
  ['the send through the endpoint of the moment instead of the one it was prepared through', [['      sendEvm(sendUrl, signer, eoaQuote, input.explorerTxBase),', "      sendEvm('https://node.example/rpc', signer, eoaQuote, input.explorerTxBase),"]],
    "send: signed by the key of the address it was prepared for, under the id of the wallet's key, sent through the endpoint it was prepared through"],
  ['the regular quote prepared through the endpoint before the failover', [['const prepared = await effects.prepareLendingSend(ep.url, input.owner, plan);', 'const prepared = await effects.prepareLendingSend(start.url, input.owner, plan);']],
    'quote (regular account): the endpoint of now, then the plan and the quote through the endpoint the failover gives, for the owner, the active network and the action'],
  ['the regular quote kept with the endpoint before the failover', [['  return { plan: value.plan, quote: value.prepared.quote, step: value.prepared.step, url };', '  return { plan: value.plan, quote: value.prepared.quote, step: value.prepared.step, url: start.url };']],
    'quote (regular account): what is kept is the plan, its quote, its step and the endpoint it was prepared through'],
  ["the spending limits of the smart-account operation given the node's endpoint", [[SMART_GATE, SMART_GATE.replace('url: bundleUrl ?? input.nodeUrl,', 'url: input.nodeUrl,')]],
    "smart: the endpoint check and the spending limits are given the endpoint of the session, not the node's; the limits are asked on the active network for the owner account as owner and sender, the token leaving counted"],
  ['the endpoint check of the smart-account operation asked when the session has no endpoint', [['const changed = bundleUrl ? await endpointProblem(bundleUrl) : null;', "const changed = await endpointProblem(bundleUrl ?? input.nodeUrl ?? '');"]],
    "smart: with no session endpoint, the endpoint check is not asked and the spending limits are given the node's endpoint"],
  // The amounts and tokens.
  ['the token leaving the account not counted by the spending limits of the send', [[SEND_GATE + '    ...(plan.tokenOutflow ? { quoteOutflows: [plan.tokenOutflow] } : {}),\n', SEND_GATE + '    quoteOutflows: [],\n']],
    'send: the spending limits are asked about the prepared transaction on the active network, for the owner and the address it was prepared for, the token leaving counted'],
  ['the token leaving the account not counted by the spending limits of the smart-account operation', [[SMART_GATE + '    ...(plan.tokenOutflow ? { quoteOutflows: [plan.tokenOutflow] } : {}),\n', SMART_GATE + '    quoteOutflows: [],\n']],
    "smart: the endpoint check and the spending limits are given the endpoint of the session, not the node's; the limits are asked on the active network for the owner account as owner and sender, the token leaving counted"],
  ['an empty outflow given to the spending limits of a smart-account withdrawal', [[SMART_GATE + '    ...(plan.tokenOutflow ? { quoteOutflows: [plan.tokenOutflow] } : {}),\n', SMART_GATE + '    quoteOutflows: plan.tokenOutflow ? [plan.tokenOutflow] : [],\n']],
    'smart: no token leaving (a withdrawal): no token outflow given to the spending limits'],
]) {
  await flowMutant(what, pairs, rowName);
}

// ---------------------------------------------------------------------------
// 4. What lend-flow.ts loads and reaches
// ---------------------------------------------------------------------------

console.log('\ncheck-lend-flow: 4. lend-flow.ts loads and reaches nothing of React Native, AsyncStorage, the key vault or the device prompt');
{
  const NATIVE = /^(react-native|@react-native-async-storage\/async-storage|expo-secure-store|expo-local-authentication)(\/|$)/;
  // The wallet provider is WalletContext.tsx and the hooks it is composed of (wallet-provider-source.mjs).
  const VAULT_FILES = ['src/wallet/storage.ts', 'src/wallet/store-keys.ts', 'src/wallet/biometric.ts', ...WALLET_PROVIDER_FILES];
  // Loading lend-flow.ts loads nothing: its import closure (every file it imports at run time, and every file those
  // import) is the file itself, with no package. Its type imports are erased.
  const closureOf = (q) => q.importClosure(FLOW_FILE);
  const c = closureOf(appSource);
  check('lend-flow.ts loads nothing at run time: its import closure is the file itself, with no package and no dynamic load',
    json(c.files) === json([FLOW_FILE]) && c.packages.length === 0 && c.dynamic.length === 0 && c.unresolved.length === 0, json(c));
  const helperImport = appSource.withOverlay({
    'src/screens/lend/moved-call-mutant.ts': "import { readPhrase } from '../../wallet/storage';\nexport const moved = readPhrase;\n",
    [FLOW_FILE]: appSource.withCallInjected(FLOW_FILE, null, { importLine: "import { moved } from './moved-call-mutant';", statement: 'void moved;' }),
  });
  check('mutant caught: storage.ts imported by a new file that lend-flow.ts imports', closureOf(helperImport).files.includes('src/wallet/storage.ts'));
  const nativeImport = appSource.withOverlay({ [FLOW_FILE]: `import { Alert } from 'react-native';\n${readApp(FLOW_FILE)}` });
  check('mutant caught: lend-flow.ts importing react-native', closureOf(nativeImport).packages.some((p) => NATIVE.test(p.module)), json(closureOf(nativeImport).packages));
  // Every effect lend-flow.ts uses comes in as a parameter (the list "lend: lend-flow.ts" names each one); nothing it
  // runs, in itself or in any app file it calls, reaches React Native, AsyncStorage, the secure store, the device
  // prompt's module or the key vault.
  const rows = reachCheckRows(appSource, {
    label: 'lend-flow.ts: no React Native, AsyncStorage, key vault or device prompt',
    rel: FLOW_FILE,
    forbidden: (n) => NATIVE.test(n) || /^(readPhrase|loadMnemonic|mnemonicToSeed|readSecureItem|AsyncStorage)$/.test(n),
    forbiddenFile: (f) => VAULT_FILES.includes(f),
    mutant: [
      { name: 'Alert', from: 'react-native', call: (n) => `${n}.alert('x')` },
      { name: 'requireLocalAuth', from: '../../wallet/biometric', call: (n) => `${n}('x')` },
      { name: 'readPhrase', from: '../../wallet/storage', call: (n) => `${n}('x')` },
    ],
    expected: blindSpotList('lend: lend-flow.ts'),
    listName: '"lend: lend-flow.ts"',
  });
  for (const [name, ok, detail] of rows) check(name, ok, detail);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
