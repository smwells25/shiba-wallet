// Entirely OFFLINE: the Wallet handle screen's flow, held to a record of what
// the screen did before its flow was separated from its layout.
//
// The screen signs and sends, from the regular account or as one
// smart-account operation: the three transactions that prepare a
// registration (the resolver, the exact USDC approval, the commitment), the
// registration and the reverse record, the removal of an open USDC approval,
// the smart account's sub-name and its own reverse record, and a renewal
// (the approval, then the renewal; one batch from the smart account). Each is
// guarded by a sequence of checks that must come before the device prompt and
// the signature. The flow (the phase type, the transitions and each step that
// has an effect) lives in src/screens/handle/handle-flow.ts, plain TypeScript
// that receives every effect it uses; src/screens/handle/useHandleFlow.ts
// binds it to React state, supplies the real effects and hands every message
// to one presenter; src/screens/HandleScreen.tsx loads what the screen shows
// and lays the views out.
//
//   0. The rules of the helper's stand-in React and loader, on which the
//      record rests (flow-trace-probe.mjs). When one does not hold, the rest
//      of this suite is not run.
//   1. The record (fixtures/handle-trace-before.json): the screen run under
//      Node by handle-trace.mjs (Handle's table on flow-trace.mjs; see the
//      headers of both), scenario by scenario, from the tree before the flow
//      was separated. Every scenario of the current tree must give the same
//      trace: every call of the wallet, the network, the stored registrations,
//      the ENS reads, quotes, plans and pre-flights, the waits, the device
//      prompt, the signature and the alerts, in order and with its arguments;
//      every state set, in order and with its value; the timers and the
//      scrolls; the headers and buttons of the view the person lands on after
//      each step, the renders it took, and what the view draws (every element
//      and the props it is given).
//   2. The helper's own rules (its refusal of an import it has no stand-in
//      for), the world's values kept apart, and mutants of the screen's files
//      caught by the record.
//   3. Each step function of handle-flow.ts run with recording fakes whose
//      confusable arguments have distinct values: its gates in the order the
//      old handlers had them, the signature last, nothing signed or sent when
//      a gate refuses, and each argument passed on; with planted mutants of
//      handle-flow.ts, each caught by a named line.
//   4. handle-flow.ts loads nothing and reaches nothing of React Native,
//      AsyncStorage, the key vault, the device prompt or the signer, with
//      mutants.
//
// A mutant that cannot be built is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-handle-flow.mjs
//
// The record was taken from the tree before the flow was separated with
//
//   node scripts/check-handle-flow.mjs --record
//
// which refuses a tree that has src/screens/handle/handle-flow.ts. A later
// tree brings it up to date in two cases only, by the modes of
// flow-rerecord.mjs (whose header says each condition):
//
//   node scripts/check-handle-flow.mjs --re-record
//
// when only what the screen draws changed: it refuses, and writes nothing,
// unless the scenarios are the same and every event other than the drawing
// (and a view's headers) is the record's; it prints each view drawn
// differently. And
//
//   node scripts/check-handle-flow.mjs --add-scenarios
//
// for a scenario new in handle-trace.mjs, run on the screen code the record
// was taken from: it refuses unless every recorded scenario gives its
// recorded trace in full. A change of what the screen does (a step, an
// argument, a button, an alert) is refused by both: it is a change of the
// record, made and reviewed on its own.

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
import { HANDLE_WORLD_RULE, runScenario, scenarios, screenFilesLoaded } from './handle-trace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'handle-trace-before.json');
const FLOW_FILE = 'src/screens/handle/handle-flow.ts';
const HOOK_FILE = 'src/screens/handle/useHandleFlow.ts';
const SCREEN_FILE = 'src/screens/HandleScreen.tsx';
const SUMMARY_FILE = 'src/screens/handle/handle-summary.ts';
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
// handlers let a throwing device prompt escape (`void onEoaApprove()` and the
// smart-account handler under `void prePrompt.guard.run`, the prompt being
// asked outside their try; C-115 (1)).
const EXPECTED_UNHANDLED = new Set(['prepare (regular): the prompt throws', 'prepare (smart): the prompt throws', 'register (regular): the prompt throws']);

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
await reRecordCommand({ argv: process.argv, who: 'check-handle-flow', fixtureFile: FIXTURE_FILE, flowFile: FLOW_FILE, appRoot: APP_ROOT, tracesOf: () => tracesOf() });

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

console.log("check-handle-flow: 0. the rules of the helper's stand-in React and loader, on which the record rests");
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

console.log('\ncheck-handle-flow: 1. every scenario as recorded before the flow was separated');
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
  check(`the record holds an unhandled rejection in exactly the ${EXPECTED_UNHANDLED.size} scenarios where the device prompt throws`,
    json(unhandled.sort()) === json([...EXPECTED_UNHANDLED].sort()), json(unhandled));
}

// ---------------------------------------------------------------------------
// 2. The helper's own rules, the world's values, and mutants of the screen's files
// ---------------------------------------------------------------------------

console.log("\ncheck-handle-flow: 2. the helper's rules; the world's values kept apart; mutants of the screen's files caught by the record");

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
  const firstEventWith = async (line) => (await runScenario(scenarios()['main: mounted, nothing prepared'], { overlay: { [HOOK_FILE]: `${line}\n${readApp(HOOK_FILE)}` } }))[0];
  const noStandIn = await firstEventWith("import { readPhrase } from '../../wallet/storage';");
  check('the helper refuses an import it has no stand-in for (the key vault, imported by the hook)',
    noStandIn[0] === 'error' && /no stand-in for the module src\/wallet\/storage\.ts/.test(noStandIn[1]), json(noStandIn));
  const noName = await firstEventWith("import { notAFunctionOfHandles } from '../../wallet/handle';");
  check('the helper refuses a name its stand-in does not have',
    noName[0] === 'error' && /has no notAFunctionOfHandles/.test(noName[1]), json(noName));
  const nowhere = await firstEventWith("import { x } from '../../wallet/no-such-module';");
  check('the helper refuses an import that does not resolve', nowhere[0] === 'error' && /does not resolve/.test(nowhere[1]), json(nowhere));
}

const REGISTER_DONE = 'register (regular): register, then the reverse record, then Done';
const PREPARE_REGULAR = 'prepare (regular): the record stored first, then transactions 1, 2 and 3 of 3, then the wait';
const PREPARE_SMART = 'prepare (smart): one operation, then the wait';
const RENEW_REGULAR = 'renew (regular): the review, the approval, the renewal, then Done';
{
  // React Native renders a state set made after an await on a later task, so
  // two sets with only microtasks between them land in one render, and a
  // task between them gives two. The record holds the render counts, so the
  // second is a difference and the first is not.
  const SETS = "      setResult({ ...sent, title: t('handle.success.title'), body: t('handle.success.body', { name: rec.name, owner: rec.owner }), anchor: 'sub' });\n      go(AFTER.done);";
  const withHop = (hop) => applyPairs(HOOK_FILE, readApp(HOOK_FILE), [[SETS, SETS.replace('\n      go(AFTER.done);', `\n      await ${hop};\n      go(AFTER.done);`)]]).text;
  const micro = withHop('Promise.resolve()');
  const macro = withHop('new Promise((r) => setImmediate(r))');
  const microDiffs = micro === null ? ['mutant not built'] : await differing({ [HOOK_FILE]: micro }, [REGISTER_DONE]);
  check("the helper's rule: a set after one more microtask lands in the same render (no difference)", microDiffs.length === 0, microDiffs[0]);
  const macroDiffs = macro === null ? [] : await differing({ [HOOK_FILE]: macro }, [REGISTER_DONE]);
  check("the helper's rule: a set after another task is another render (a difference)", macroDiffs.length > 0, macro === null ? 'mutant not built' : 'no difference');
}
{
  // The values of the world that a step could pass in place of one another (the two owners and the two smart
  // accounts, the resolvers, USDC, the registrar, the networks, the endpoints, the fees, the labels, the hashes)
  // are distinct in every world the scenarios make, so a swap of one for another shows in the record.
  const problems = scenarioConfusableProblems(HANDLE_WORLD_RULE, scenarios());
  check("the world's confusable values are distinct in every scenario (HANDLE_WORLD_RULE)", problems.length === 0, problems.slice(0, 5).join('; '));
}

// What each step is handed, in the screen's own files.
await screenMutant('the smart-account confirm calling the operation outside the pre-prompt guard',
  SCREEN_FILE, [['const onAaApprove = () => void prePrompt.guard.run((step) => aaApproveGuarded(step));', 'const onAaApprove = () => void aaApproveGuarded(() => {});']],
  ['prepare (smart): the prompt refused']);
// The screen's presenter, as written in the screen.
const PRESENTER = 'present: (...alert) => Alert.alert(...alert),';
await screenMutant('the presenter dropping the detail of a message', SCREEN_FILE, [[PRESENTER, "present: (title, _detail, buttons) => Alert.alert(title, '', buttons),"]],
  ['prepare (regular): the prompt refused']);
await screenMutant('the presenter dropping the buttons of a message', SCREEN_FILE, [[PRESENTER, 'present: (title, detail) => Alert.alert(title, detail),']], ['card: Forget']);
await screenMutant("the regular account's send signed under the active network instead of the id of the wallet's key",
  HOOK_FILE, [['{ job, eoaQuote, quotedUrl, owner: address, caip2, chainId: EVM_CHAIN_ID,', '{ job, eoaQuote, quotedUrl, owner: address, caip2, chainId: caip2,']], [PREPARE_REGULAR]);
await screenMutant("the smart-account operation signed under the active network instead of the id of the wallet's key",
  HOOK_FILE, [['{ job, aaQuote: q, bundle, url, owner: address, caip2, chainId: EVM_CHAIN_ID,', '{ job, aaQuote: q, bundle, url, owner: address, caip2, chainId: caip2,']], [PREPARE_SMART]);
await screenMutant("the regular account's send without the explorer's address",
  HOOK_FILE, [['explorerTxBase: evmChain.explorerTxBase, usdcAddress: HANDLE_USDC.address }', 'explorerTxBase: null, usdcAddress: HANDLE_USDC.address }']], [REGISTER_DONE]);
await screenMutant('the USDC counted by the spending limits of the regular account named by another address (the account)',
  HOOK_FILE, [['explorerTxBase: evmChain.explorerTxBase, usdcAddress: HANDLE_USDC.address }', 'explorerTxBase: evmChain.explorerTxBase, usdcAddress: address }']], [REGISTER_DONE]);
await screenMutant('a return to the main view that does not read the chain again',
  HOOK_FILE, [['    setPhase(AFTER.back);\n    reload();\n  };', '    setPhase(AFTER.back);\n  };']], ['register (regular): the pre-flight says too new']);
await screenMutant("a phase of the flow's table changed: the regular account's signature shown on the confirm instead of the sending view",
  FLOW_FILE, [["  send: { signing: 'tx-sending' },", "  send: { signing: 'tx-confirm' },"]], [PREPARE_REGULAR]);
await screenMutant("a phase of the flow's table changed: a refused check opens the review",
  FLOW_FILE, [["refused: 'main' },", "refused: 'review' },"]], ['check: the name is taken']);
await screenMutant('the wait read again by the register gate said as nothing',
  HOOK_FILE, [["      case 'wait':\n        backToMain(t('handle.card.recheck'));\n        return;\n    }\n  };", "      case 'wait':\n        backToMain(null);\n        return;\n    }\n  };"]],
  ['register (regular): the gate reads the wait again, no prompt']);
await screenMutant('a renewal stopped by its gate scrolled to the notice instead of "Your names"',
  HOOK_FILE, [["if (outcome.gate === 'renewal') backToMain(outcome.text, 'names');", 'if (outcome.gate === \'renewal\') backToMain(outcome.text);']],
  ["renew (regular): the renewal's gate stops it, no prompt"]);
await screenMutant('a message presented with another title (the endpoint change)',
  HOOK_FILE, [['present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);', "present(tx('Not sent'), outcome.message);"]], ['prepare (regular): the endpoint moved before transaction 1']);
await screenMutant("the owner's label of the regular and the smart account swapped",
  HOOK_FILE, [["kind === 'smart' ? `${t('receive.smart.label')}", "kind !== 'smart' ? `${t('receive.smart.label')}"]], ['check: available, the review, then Back']);
await screenMutant('the name checked for the regular account when the smart account is chosen',
  HOOK_FILE, [["const owner = ownerKind === 'smart' ? shownSmartAddress : address;", 'const owner = address;']], ['check: available for the smart account, the review']);
await screenMutant("the registration stored as the regular account's when the smart account is chosen",
  HOOK_FILE, [['storeRegistration({ quoted, signer: address, ownerKind }', "storeRegistration({ quoted, signer: address, ownerKind: 'regular' }"]], [PREPARE_SMART]);
await screenMutant('the record forgotten after the registration under the owner instead of the signer',
  HOOK_FILE, [['await forgetPendingHandle(AsyncStorage, rec.signer).catch(() => undefined);', 'await forgetPendingHandle(AsyncStorage, rec.owner).catch(() => undefined);']],
  ['register (smart): one operation with the reverse record, then Done']);
await screenMutant('a renewal continued from another account than the one that pays',
  HOOK_FILE, [['if (plan.plan.payer.toLowerCase() !== address.toLowerCase()) {', 'if (false) {']], ['renew (regular): the account changed on the review']);
await screenMutant("the smart account's open approval set to 0 from the regular account",
  HOOK_FILE, [["kind: 'revoke', path: kind === 'smart' ? 'aa' : 'eoa',", "kind: 'revoke', path: 'eoa',"]], ["revoke (smart): the smart account's open approval set to 0"]);
// The review object: what a review shows comes from the one object the hook hands over.
const REVIEW = 'const review = { quoted, renewal, job, eoaQuote, aaQuote, quotedUrl, renewApproveTxid, notice };';
for (const [what, to, name] of [
  ['the name quoted for the review', 'const review = { quoted: null, renewal, job, eoaQuote, aaQuote, quotedUrl, renewApproveTxid, notice };', 'check: available, the review, then Back'],
  ['the renewal being reviewed', 'const review = { quoted, renewal: null, job, eoaQuote, aaQuote, quotedUrl, renewApproveTxid, notice };', 'renew (regular): Back from the review'],
  ['the job being confirmed', 'const review = { quoted, renewal, job: null, eoaQuote, aaQuote, quotedUrl, renewApproveTxid, notice };', 'prepare (regular): Back from transaction 1'],
  ["the regular account's quote", 'const review = { quoted, renewal, job, eoaQuote: null, aaQuote, quotedUrl, renewApproveTxid, notice };', 'prepare (regular): Back from transaction 1'],
  ["the smart account's quote", 'const review = { quoted, renewal, job, eoaQuote, aaQuote: null, quotedUrl, renewApproveTxid, notice };', 'prepare (smart): Back'],
  ['the endpoint the quote was prepared through', 'const review = { quoted, renewal, job, eoaQuote, aaQuote, quotedUrl: null, renewApproveTxid, notice };', PREPARE_REGULAR],
  ["the renewal's approval transaction", 'const review = { quoted, renewal, job, eoaQuote, aaQuote, quotedUrl, renewApproveTxid: null, notice };', RENEW_REGULAR],
  ['the notice of the main view', 'const review = { quoted, renewal, job, eoaQuote, aaQuote, quotedUrl, renewApproveTxid, notice: null };', 'register (regular): the pre-flight says too new'],
]) {
  await screenMutant(`a value of the review object changed: ${what}`, HOOK_FILE, [[REVIEW, to]], [name]);
}
{
  // Every message the flow presents goes through the one presenter the screen hands over: the screen's presenter is
  // marked, every scenario is run, and every alert must carry the mark. The screen's one Alert.alert is that presenter.
  const MARKED = 'present: (title, ...rest) => Alert.alert(`‹presented› ${title}`, ...rest),';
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
    ["        present(tx('Not sent'), outcome.message);", "        Alert.alert(tx('Not sent'), outcome.message);"],
  ]);
  const found = bypass.text === null ? [bypass.why] : await presenterProblems({ [SCREEN_FILE]: marked.text, [HOOK_FILE]: bypass.text });
  check('MUTANT (the hook presenting a message itself, past the presenter) is caught', bypass.text !== null && found.length > 0 && !found.some((f) => f.endsWith('did not run')), found[0] ?? 'every alert went through the presenter');
  // The view reads what a review shows from the one object.
  const screen = readApp(SCREEN_FILE);
  const hook = readApp(HOOK_FILE);
  check('the screen takes what a review shows from the one object the hook hands over (flow.review), and the hook hands those values over nowhere else',
    screen.includes('const { quoted, renewal, job, eoaQuote, aaQuote, quotedUrl, renewApproveTxid, notice } = flow.review;') &&
      !/\b(?:quoted|renewal|job|eoaQuote|aaQuote|quotedUrl|renewApproveTxid|notice),\n/.test(hook.slice(hook.indexOf('  return {\n    phase,'), hook.indexOf('export type HandleFlowState'))));
}

// ---------------------------------------------------------------------------
// 3. Each step of handle-flow.ts with recording fakes
// ---------------------------------------------------------------------------

console.log('\ncheck-handle-flow: 3. each step of handle-flow.ts with recording fakes; mutants of handle-flow.ts');

// Distinct values for every argument a step could pass in place of another: the owner of the moment, the owner a
// registration is for and its signer, the account that pays a renewal and the account a smart-account batch would
// come from; USDC and the address of a call; the active network and the id the wallet's EVM key is kept under; the
// endpoint a quote was prepared through, the endpoint of now and a smart-account session's; the amounts.
const OWNER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const RECORD_OWNER = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const RECORD_SIGNER = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
const PAYER = '0xBfC91D59fdAA134A4ED45f7B584cAf96D7792Eff';
const OTHER_SENDER = '0xdD2FD4581271e230360230F9337D5c0430Bf44C0';
const USDC = '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d';
const CALL_TO = '0x8d09a4502Cc8Cf1547aD300E066060D043f6982D';
const SECOND_TO = '0x2546BcD3c84621e976D8185a91A922aE77ECEc30';
const CAIP2 = 'eip155:11155111';
const KEY_CHAIN = 'eip155:1';
const QUOTED_URL = 'https://quoted.example/rpc';
const NODE_URL = 'https://node.example/rpc';
const SESSION_URL = 'https://session.example/rpc';
const EXPLORER = 'https://explorer.example/tx/';
const CALLS = Object.freeze([Object.freeze({ to: CALL_TO, value: 7n, data: '0xc0de' }), Object.freeze({ to: SECOND_TO, value: 0n, data: '0xbeef' })]);
const RENEW_JOB_CALLS = Object.freeze([Object.freeze({ to: SECOND_TO, value: 0n, data: '0x2d06649b' })]);
const REC = Object.freeze({ name: 'alice.eth', label: 'alice', owner: RECORD_OWNER, signer: RECORD_SIGNER, total: '5000000', deploysResolver: false, recordTx: null });
const OTHER_REC = Object.freeze({ ...REC, name: 'carol.eth', label: 'carol' });
const RENEWAL = Object.freeze({
  plan: Object.freeze({ payer: PAYER, total: 3_000_000n, renew: Object.freeze({ calls: Object.freeze([{ to: USDC, value: 0n, data: '0x095ea7b3' }, { to: SECOND_TO, value: 0n, data: '0x2d06649b' }]) }) }),
  sends: Object.freeze([Object.freeze([{ to: USDC, value: 0n, data: '0x095ea7b3' }]), Object.freeze([{ to: SECOND_TO, value: 0n, data: '0x2d06649b' }])]),
});
const job = (over) => Object.freeze({ kind: 'revoke', path: 'eoa', calls: CALLS, lines: [], position: null, title: 'The prompt of the job', record: null, prepareIndex: null, name: 'job-name.eth', ...over });
const REVOKE_JOB = job({ revokeOwner: OWNER });
const PREPARE_JOB = job({ kind: 'prepare', record: REC, prepareIndex: 0, position: { index: 0, count: 3 }, title: 'Prepare alice.eth', name: REC.name });
const REGISTER_JOB = job({ kind: 'register', record: REC, title: 'Register alice.eth', name: REC.name });
const RENEW_JOB = job({ kind: 'renew', path: 'aa', calls: RENEW_JOB_CALLS, title: 'Renew bob.eth', name: 'bob.eth', renewal: RENEWAL });
const EOA_QUOTE = Object.freeze({ simulation: Object.freeze({ ok: true }), fee: 21n, to: CALL_TO });
const FAILED_QUOTE = Object.freeze({ simulation: Object.freeze({ ok: false, reason: 'execution reverted: 51' }), fee: 21n, to: CALL_TO });
const AA_QUOTE = Object.freeze({ prepared: 'aa', sender: PAYER, accountType: 'kernel-v3.3', deployed: true });
const SIGNER = Object.freeze({ address: OWNER });
const BUNDLE = Object.freeze({ bundler: '#bundler', node: '#bundleNode' });
const START_EP = Object.freeze({ url: NODE_URL, network: { chainId: CAIP2 } });
const REFUSED = { ok: false, message: 'Authentication failed.' };
const QUOTED = Object.freeze({ quote: { name: 'alice.eth', total: 5_000_000n } });
const OWNED = Object.freeze({ label: 'bob', name: 'bob.eth', owner: PAYER, ownerKind: 'smart' });
const RENEW_QUOTED = (allowance) => Object.freeze({ allowance, quote: { total: 3_000_000n } });
const SIGN_NAMES = ['signWith', 'sendEvm', 'sendAa'];
const PROMPT_NAMES = ['spendingGateForQuote', 'requireLocalAuth'];

/**
 * A recording run of one step: every effect records [name, ...arguments] in
 * `log` and answers from `answers` (a value, an Error to throw, or a function
 * of the arguments); progress records ['progress:<kind>'] and the pre-prompt
 * guard's step ['step:<stage>']. The register and renewal gates are stand-ins
 * that call what they are handed in the order handle.ts's gates do (the
 * progress, then the pre-flight, then the authorization) and answer as
 * `answers.gateRegister` / `answers.gateRenewal` say; readProgressUntil reads
 * once and asks the step's own predicate whether that read is stale. The
 * gates themselves are held by scripts/check-handle.mjs.
 */
function fakes(answers) {
  const log = [];
  const answer = (name, fallback, args) => {
    const a = Object.hasOwn(answers, name) ? answers[name] : fallback;
    if (a instanceof Error) throw a;
    return typeof a === 'function' ? a(...args) : a;
  };
  const fx = (name, fallback) => async (...args) => {
    log.push([name, ...args]);
    return answer(name, fallback, args);
  };
  const syncFx = (name, fallback) => (...args) => {
    log.push([name, ...args]);
    return answer(name, fallback, args);
  };
  const effects = {
    endpointProblem: fx('endpointProblem', null),
    spendingGateForQuote: fx('spendingGateForQuote', true),
    requireLocalAuth: fx('requireLocalAuth', { ok: true, gated: true }),
    transportFor: syncFx('transportFor', (url) => `#node:${url}`),
    gateRegister: async (deps) => {
      log.push(['gateRegister', deps.name]);
      const progress = await deps.progress();
      const g = answers.gateRegister ?? 'authorize';
      if (g === 'wait') return { kind: 'wait', progress };
      if (g === 'stopped') return { kind: 'stopped', text: 'Stopped by the register gate.' };
      await deps.preflight();
      return (await deps.authorize()) ? { kind: 'authorized' } : { kind: 'not-authorized' };
    },
    gateRenewal: async (deps) => {
      log.push(['gateRenewal', deps.name]);
      await deps.preflight();
      if (answers.gateRenewal === 'stopped') return { kind: 'stopped', text: 'Stopped by the renewal gate.' };
      return (await deps.authorize()) ? { kind: 'authorized' } : { kind: 'not-authorized' };
    },
    readHandleProgress: fx('readHandleProgress', { kind: 'ready' }),
    preflightRegister: fx('preflightRegister', { kind: 'ok' }),
    preflightRenewal: fx('preflightRenewal', { kind: 'ok', via: 'eth_call' }),
    signWith: async (chainId, expectAddress, withSigner) => {
      log.push(['signWith', chainId, expectAddress]);
      if (answers.signWith instanceof Error) throw answers.signWith;
      return withSigner(SIGNER);
    },
    sendEvm: fx('sendEvm', { txid: '0xsent', explorerUrl: null }),
    saveRecord: fx('saveRecord', undefined),
    waitForTx: fx('waitForTx', 'success'),
    checkAaQuoteBeforeApproval: fx('checkAaQuoteBeforeApproval', undefined),
    afterDeviceApproval: fx('afterDeviceApproval', undefined),
    sendAa: fx('sendAa', { userOpHash: '0xop' }),
    waitForAaReceipt: fx('waitForAaReceipt', { summary: { success: true, txHash: '0xbundle' } }),
    prepareAaCalls: fx('prepareAaCalls', AA_QUOTE),
    currentEndpoint: fx('currentEndpoint', START_EP),
    prepareEvmSend: fx('prepareEvmSend', EOA_QUOTE),
    readProgressUntil: async (read, stale, options) => {
      log.push(['readProgressUntil', options]);
      if (answers.readProgressUntil instanceof Error) throw answers.readProgressUntil;
      const progress = await read();
      return { progress, stale: stale(progress), reads: 1 };
    },
    readHandleRenewalResult: fx('readHandleRenewalResult', { result: { extended: true }, logged: null }),
    quoteHandle: fx('quoteHandle', QUOTED),
    readOwnedHandle: fx('readOwnedHandle', OWNED),
    newHandlePlan: syncFx('newHandlePlan', { record: REC }),
    quoteHandleRenewal: fx('quoteHandleRenewal', RENEW_QUOTED(0n)),
    planHandleRenewal: syncFx('planHandleRenewal', RENEWAL),
  };
  const progress = (p) => log.push([`progress:${p.kind}`]);
  const step = (stage) => log.push([`step:${stage}`]);
  const names = () => log.map((e) => e[0]);
  const call = (name) => log.find((e) => e[0] === name);
  return { log, effects, progress, step, names, call };
}

const QUOTE_INPUT = Object.freeze({ job: PREPARE_JOB, owner: OWNER, caip2: CAIP2, bundle: BUNDLE, usdc: { address: USDC, symbol: 'USDC' } });
const AUTH_INPUT = Object.freeze({ job: REVOKE_JOB, quote: EOA_QUOTE, sendUrl: QUOTED_URL, caip2: CAIP2, owner: OWNER, usdcAddress: USDC });
const SEND_INPUT = Object.freeze({ job: PREPARE_JOB, eoaQuote: EOA_QUOTE, quotedUrl: QUOTED_URL, owner: OWNER, caip2: CAIP2, chainId: KEY_CHAIN, explorerTxBase: EXPLORER, usdcAddress: USDC });
const SMART_INPUT = Object.freeze({ job: PREPARE_JOB, aaQuote: AA_QUOTE, bundle: BUNDLE, url: SESSION_URL, owner: OWNER, caip2: CAIP2, chainId: KEY_CHAIN, usdcAddress: USDC });
const none = (f, list) => list.every((n) => !f.names().includes(n));
const flowsTo = (f, list) => json(f.names()) === json(list);
const outflowsOf = (gate) => json(gate?.quoteOutflows?.map((o) => [o.token, String(o.amount)]) ?? null);

/** The rows of section 3 for a module with handle-flow.ts's exports, as [name, ok, detail]. */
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

  // Quoting a job for its confirm.
  await run('quote', async () => {
    let f = fakes({});
    let out = await flow.quoteJob({ ...QUOTE_INPUT, job: { ...REGISTER_JOB, path: 'aa' } }, f.effects, f.progress);
    const prepared = f.call('prepareAaCalls');
    row("quote (smart account): one operation for the owner of the moment, of the job's calls, shown to the first call's address, the USDC it takes declared, and nothing of the regular account",
      out.kind === 'aa-ready' && out.quote === AA_QUOTE && flowsTo(f, ['progress:quoting', 'prepareAaCalls']) &&
        prepared?.[1] === BUNDLE && prepared?.[2] === OWNER && prepared?.[3] === REGISTER_JOB.calls && prepared?.[4]?.displayTo === CALL_TO &&
        jsonBig(prepared?.[4]?.tokenSpend) === jsonBig({ contract: USDC, amount: 5_000_000n, symbol: 'USDC' }),
      jsonBig(prepared?.slice(2)));
    f = fakes({});
    await flow.quoteJob({ ...QUOTE_INPUT, job: { ...PREPARE_JOB, path: 'aa' } }, f.effects, f.progress);
    row('quote (smart account): a job that takes no USDC declares none', f.call('prepareAaCalls') && !('tokenSpend' in f.call('prepareAaCalls')[4]), jsonBig(f.call('prepareAaCalls')?.[4]));
    f = fakes({});
    out = await flow.quoteJob({ ...QUOTE_INPUT, job: { ...PREPARE_JOB, path: 'aa' }, bundle: null }, f.effects, f.progress);
    row('quote (smart account): no session: nothing prepared', out.kind === 'no-session' && flowsTo(f, ['progress:quoting']), jsonBig(f.names()));
    f = fakes({ prepareAaCalls: { ...AA_QUOTE, sender: OTHER_SENDER } });
    out = await flow.quoteJob({ ...QUOTE_INPUT, job: RENEW_JOB }, f.effects, f.progress);
    row('quote (renewal from the smart account): a batch that would come from another account than the payer is refused', out.kind === 'wrong-payer', jsonBig(out));
    f = fakes({ prepareAaCalls: { ...AA_QUOTE, sender: PAYER.toLowerCase() } });
    out = await flow.quoteJob({ ...QUOTE_INPUT, job: RENEW_JOB }, f.effects, f.progress);
    row('quote (renewal from the smart account): the payer written in another case is the same account, and the batch declares the renewal price',
      out.kind === 'aa-ready' && jsonBig(f.call('prepareAaCalls')?.[4]?.tokenSpend?.amount) === jsonBig(3_000_000n), jsonBig(out));
    f = fakes({});
    out = await flow.quoteJob(QUOTE_INPUT, f.effects, f.progress);
    const evm = f.call('prepareEvmSend');
    row("quote (regular account): the endpoint of now, then the job's first call quoted through it for the owner of the moment on the active network; the endpoint kept with the quote",
      out.kind === 'eoa-ready' && out.quote === EOA_QUOTE && out.url === NODE_URL && flowsTo(f, ['progress:quoting', 'currentEndpoint', 'prepareEvmSend']) &&
        evm?.[1] === NODE_URL && evm?.[2] === OWNER && evm?.[3] === CALL_TO && evm?.[4] === 7n && evm?.[5] === '0xc0de' && evm?.[6] === CAIP2,
      jsonBig(evm));
    f = fakes({ prepareEvmSend: new Error('node down') });
    out = await flow.quoteJob(QUOTE_INPUT, f.effects, f.progress);
    row('quote: a failed preparation is a failure', out.kind === 'failed' && out.error.message === 'node down', jsonBig(out));
  });

  // The gates before the signature.
  await run('authorize', async () => {
    let f = fakes({});
    let out = await flow.authorizeJob(AUTH_INPUT, f.effects);
    const gate = f.call('spendingGateForQuote')?.[1];
    row('authorize (a job with no gate of its own): the spending limits, then the device prompt titled for the job',
      out.kind === 'authorized' && flowsTo(f, PROMPT_NAMES) && f.call('requireLocalAuth')?.[1] === 'The prompt of the job', jsonBig(f.log));
    row('authorize: the spending limits are asked about the quote on the active network, for the owner as owner and sender, through the endpoint of the send, with no USDC counted for a job that takes none',
      gate?.chain === CAIP2 && gate?.owner === OWNER && gate?.from === OWNER && gate?.quote === EOA_QUOTE && gate?.url === QUOTED_URL && !('quoteOutflows' in gate),
      jsonBig(gate));
    f = fakes({ spendingGateForQuote: false });
    out = await flow.authorizeJob(AUTH_INPUT, f.effects);
    row('authorize: over the spending limits: no prompt, and the limits say why themselves (over-limit, no message)', out.kind === 'over-limit' && none(f, ['requireLocalAuth']), jsonBig([out, f.names()]));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.authorizeJob(AUTH_INPUT, f.effects);
    row('authorize: the prompt refused: not approved, with its message', out.kind === 'not-approved' && out.message === REFUSED.message, jsonBig(out));
    f = fakes({ requireLocalAuth: new Error('prompt unavailable') });
    const thrown = await flow.authorizeJob(AUTH_INPUT, f.effects).then(() => null, (e) => e);
    row('authorize: a device prompt that throws rejects the step (the record holds the old handlers doing the same)', thrown instanceof Error && thrown.message === 'prompt unavailable', jsonBig(f.names()));
    f = fakes({});
    out = await flow.authorizeJob({ ...AUTH_INPUT, job: PREPARE_JOB }, f.effects);
    row('authorize (prepare): no register gate, only the spending limits and the prompt', out.kind === 'authorized' && flowsTo(f, PROMPT_NAMES), jsonBig(f.names()));

    // The register gate.
    f = fakes({});
    out = await flow.authorizeJob({ ...AUTH_INPUT, job: REGISTER_JOB }, f.effects);
    row("authorize (register): the register gate first (the progress read again, then the register pre-flight), then the spending limits, then the prompt",
      out.kind === 'authorized' && flowsTo(f, ['transportFor', 'gateRegister', 'readHandleProgress', 'preflightRegister', ...PROMPT_NAMES]), jsonBig(f.names()));
    row("authorize (register): the gate is named for the record's name, and both reads go to the record through the endpoint of the send; the USDC the registration takes is counted",
      f.call('gateRegister')?.[1] === REC.name && f.call('transportFor')?.[1] === QUOTED_URL &&
        f.call('readHandleProgress')?.[1] === `#node:${QUOTED_URL}` && f.call('readHandleProgress')?.[2] === REC &&
        f.call('preflightRegister')?.[1] === `#node:${QUOTED_URL}` && f.call('preflightRegister')?.[2] === REC &&
        outflowsOf(f.call('spendingGateForQuote')?.[1]) === jsonBig([[USDC, '5000000']]),
      jsonBig(f.log.slice(0, 4).concat([f.call('spendingGateForQuote')])));
    f = fakes({ gateRegister: 'wait' });
    out = await flow.authorizeJob({ ...AUTH_INPUT, job: REGISTER_JOB }, f.effects);
    row('authorize (register): the gate reads the wait: a wait, with no spending check and no prompt', out.kind === 'wait' && none(f, PROMPT_NAMES), jsonBig([out, f.names()]));
    f = fakes({ gateRegister: 'stopped' });
    out = await flow.authorizeJob({ ...AUTH_INPUT, job: REGISTER_JOB }, f.effects);
    row("authorize (register): the gate stops it: stopped by the register gate with the gate's sentence, no spending check and no prompt",
      out.kind === 'stopped' && out.gate === 'register' && out.text === 'Stopped by the register gate.' && none(f, PROMPT_NAMES), jsonBig([out, f.names()]));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.authorizeJob({ ...AUTH_INPUT, job: REGISTER_JOB }, f.effects);
    row('authorize (register): the prompt refused after the gate passed: not approved, with its message', out.kind === 'not-approved' && out.message === REFUSED.message, jsonBig(out));

    // The renewal gate.
    f = fakes({});
    out = await flow.authorizeJob({ ...AUTH_INPUT, job: RENEW_JOB, quote: AA_QUOTE }, f.effects);
    row("authorize (renewal): the renewal's pre-flight read again first, then the spending limits, then the prompt",
      out.kind === 'authorized' && flowsTo(f, ['transportFor', 'gateRenewal', 'preflightRenewal', ...PROMPT_NAMES]), jsonBig(f.names()));
    const pre = f.call('preflightRenewal');
    row("authorize (renewal): the gate is named for the job's name; the pre-flight is of the job's calls from the payer, through the endpoint of the send; the renewal's price is counted",
      f.call('gateRenewal')?.[1] === 'bob.eth' && pre?.[1] === `#node:${QUOTED_URL}` && pre?.[2] === PAYER && pre?.[3] === RENEW_JOB_CALLS &&
        outflowsOf(f.call('spendingGateForQuote')?.[1]) === jsonBig([[USDC, '3000000']]),
      jsonBig([f.call('gateRenewal'), pre, f.call('spendingGateForQuote')?.[1]?.quoteOutflows]));
    f = fakes({ gateRenewal: 'stopped' });
    out = await flow.authorizeJob({ ...AUTH_INPUT, job: RENEW_JOB, quote: AA_QUOTE }, f.effects);
    row("authorize (renewal): the gate stops it: stopped by the renewal gate with the gate's sentence, no spending check and no prompt",
      out.kind === 'stopped' && out.gate === 'renewal' && out.text === 'Stopped by the renewal gate.' && none(f, PROMPT_NAMES), jsonBig([out, f.names()]));
  });

  // A job sent from the regular account.
  await run('send', async () => {
    let f = fakes({});
    let out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send (prepare, transaction 1): the endpoint check, the spending limits, the prompt, then the signature and the send; the hash kept with the record; then the wait',
      out.kind === 'waited' && out.status === 'success' &&
        flowsTo(f, ['endpointProblem', ...PROMPT_NAMES, 'progress:signing', 'signWith', 'sendEvm', 'saveRecord', 'transportFor', 'waitForTx']),
      jsonBig(f.names()));
    row('send (prepare, transaction 1): the record kept is the record with the hash of the send, and the job handed back carries it',
      jsonBig(f.call('saveRecord')?.[1]) === jsonBig({ ...REC, recordTx: '0xsent' }) && out.doneJob?.record?.recordTx === '0xsent' && out.doneJob?.prepareIndex === 0 && out.sent?.txid === '0xsent',
      jsonBig([f.call('saveRecord'), out.doneJob?.record]));
    const signed = f.call('signWith');
    const sent = f.call('sendEvm');
    row("send: signed by the key of the owner of the moment, under the id of the wallet's key; sent, and waited for, through the endpoint the quote was prepared through",
      signed?.[1] === KEY_CHAIN && signed?.[2] === OWNER && sent?.[1] === QUOTED_URL && sent?.[2] === SIGNER && sent?.[3] === EOA_QUOTE && sent?.[4] === EXPLORER &&
        f.call('endpointProblem')?.[1] === QUOTED_URL && f.call('transportFor')?.[1] === QUOTED_URL && f.call('waitForTx')?.[1] === `#node:${QUOTED_URL}` && f.call('waitForTx')?.[2] === '0xsent',
      jsonBig([signed, sent?.slice(0, 2), f.call('waitForTx')]));
    f = fakes({});
    out = await flow.sendFromAccount({ ...SEND_INPUT, job: { ...PREPARE_JOB, prepareIndex: 1 } }, f.effects, f.progress);
    row('send (prepare, transaction 2): nothing is kept with the record, and the job handed back is the job sent', out.kind === 'waited' && none(f, ['saveRecord']) && out.doneJob?.prepareIndex === 1 && out.doneJob?.record === REC, jsonBig(f.names()));
    f = fakes({});
    out = await flow.sendFromAccount({ ...SEND_INPUT, job: { ...PREPARE_JOB, record: { ...REC, deploysResolver: true } } }, f.effects, f.progress);
    row('send (prepare, a new resolver): nothing is kept with the record', out.kind === 'waited' && none(f, ['saveRecord']), jsonBig(f.names()));
    f = fakes({ saveRecord: new Error('storage full') });
    out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send (prepare, transaction 1): a hash that cannot be kept does not stop the wait', out.kind === 'waited' && f.names().includes('waitForTx'), jsonBig([out.kind, f.names()]));
    f = fakes({ waitForTx: 'reverted' });
    out = await flow.sendFromAccount({ ...SEND_INPUT, job: REVOKE_JOB }, f.effects, f.progress);
    row('send: what the wait says is handed back as it is', out.kind === 'waited' && out.status === 'reverted' && out.doneJob === REVOKE_JOB, jsonBig(out.kind));
    f = fakes({ endpointProblem: 'The endpoint changed.' });
    out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: the endpoint changed: no spending check, nothing prompted, signed or sent', out.kind === 'endpoint-changed' && out.message === 'The endpoint changed.' && flowsTo(f, ['endpointProblem']), jsonBig(f.names()));
    f = fakes({});
    out = await flow.sendFromAccount({ ...SEND_INPUT, eoaQuote: FAILED_QUOTE }, f.effects, f.progress);
    row('send: a failed pre-flight simulation, after the endpoint check: no spending check, nothing prompted, signed or sent',
      out.kind === 'simulation-failed' && out.reason === 'execution reverted: 51' && flowsTo(f, ['endpointProblem']), jsonBig(f.names()));
    f = fakes({ spendingGateForQuote: false });
    out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: over the spending limits: nothing prompted, signed or sent', out.kind === 'over-limit' && none(f, ['requireLocalAuth', 'progress:signing', ...SIGN_NAMES]), jsonBig(f.names()));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: the prompt refused: nothing signed or sent', out.kind === 'not-approved' && out.message === REFUSED.message && none(f, ['progress:signing', ...SIGN_NAMES]), jsonBig(f.names()));
    f = fakes({ gateRegister: 'stopped' });
    out = await flow.sendFromAccount({ ...SEND_INPUT, job: REGISTER_JOB }, f.effects, f.progress);
    row('send (register): the register gate stops it: nothing prompted, signed or sent', out.kind === 'stopped' && none(f, ['requireLocalAuth', 'progress:signing', ...SIGN_NAMES]), jsonBig(f.names()));
    f = fakes({ signWith: new Error('key unavailable') });
    out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: a failed signature is a failure: nothing sent, kept or waited for', out.kind === 'failed' && none(f, ['sendEvm', 'saveRecord', 'waitForTx']), jsonBig(f.names()));
    f = fakes({ requireLocalAuth: new Error('prompt unavailable') });
    const thrown = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress).then(() => null, (e) => e);
    row('send: a device prompt that throws rejects the step, nothing signed (the record holds the old handler doing the same)',
      thrown instanceof Error && thrown.message === 'prompt unavailable' && none(f, SIGN_NAMES), jsonBig(f.names()));
  });

  // A job sent as one smart-account operation.
  await run('smart', async () => {
    let f = fakes({});
    let out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the fee floor, "final", the spending limits, the device prompt, "approved", then the signature, the submission and the wait for its receipt',
      out.kind === 'included' && out.txHash === '0xbundle' && out.userOpHash === '0xop' &&
        flowsTo(f, ['checkAaQuoteBeforeApproval', 'step:final', ...PROMPT_NAMES, 'afterDeviceApproval', 'progress:signing', 'signWith', 'sendAa', 'waitForAaReceipt']),
      jsonBig(f.names()));
    const submitted = f.call('sendAa');
    const waited = f.call('waitForAaReceipt');
    row("smart: the fee floor is checked with the session's bundler and the quote; the submission is a 'handle' operation of the session signed by the owner of the moment under the id of the wallet's key; its receipt waited for two minutes, every three seconds",
      f.call('checkAaQuoteBeforeApproval')?.[1] === BUNDLE.bundler && f.call('checkAaQuoteBeforeApproval')?.[2] === AA_QUOTE &&
        submitted?.[1] === BUNDLE && submitted?.[2] === SIGNER && submitted?.[3] === AA_QUOTE && jsonBig(submitted?.[4]) === jsonBig({ kind: 'handle' }) &&
        f.call('signWith')?.[1] === KEY_CHAIN && f.call('signWith')?.[2] === OWNER && f.call('afterDeviceApproval')?.[1] === f.step &&
        waited?.[1] === BUNDLE && waited?.[2] === '0xop' && jsonBig(waited?.[3]) === jsonBig({ timeoutMs: 120_000, pollMs: 3_000 }),
      jsonBig([f.call('signWith'), submitted?.[4], waited?.slice(2)]));
    const gate = f.call('spendingGateForQuote')?.[1];
    row("smart: the spending limits are asked about the operation on the active network, for the owner as owner and sender, through the session's endpoint",
      gate?.chain === CAIP2 && gate?.owner === OWNER && gate?.from === OWNER && gate?.quote === AA_QUOTE && gate?.url === SESSION_URL, jsonBig(gate));
    // afterDeviceApproval resolves only when the screen has drawn the "approved" line: nothing may be signed before.
    let release;
    f = fakes({ afterDeviceApproval: () => new Promise((r) => { release = r; }) });
    const pending = flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
    const beforeRelease = f.names().includes('signWith') || f.names().includes('progress:signing');
    if (release) release();
    out = await pending;
    row('smart: nothing is signed, and the screen does not move on, until the "approved" stage has been drawn (afterDeviceApproval awaited)',
      typeof release === 'function' && !beforeRelease && out.kind === 'included', jsonBig(f.names()));
    f = fakes({ waitForAaReceipt: { summary: { success: false, txHash: '0xbundle' } } });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row("smart: a receipt that says it failed is reverted, naming the bundle's transaction", out.kind === 'reverted' && out.hash === '0xbundle', jsonBig(out));
    f = fakes({ waitForAaReceipt: { summary: { success: true, txHash: null } } });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: a receipt with no transaction hash is not taken as included; it is reverted, naming the operation hash', out.kind === 'reverted' && out.hash === '0xop', jsonBig(out));
    f = fakes({ checkAaQuoteBeforeApproval: new Error('fee floor rose') });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the fee floor rose: back before "final", the spending limits and the prompt',
      out.kind === 'floor-rose' && out.error.message === 'fee floor rose' && none(f, ['step:final', ...PROMPT_NAMES, ...SIGN_NAMES]), jsonBig(f.names()));
    f = fakes({ spendingGateForQuote: false });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: over the spending limits: nothing prompted, signed or sent', out.kind === 'over-limit' && none(f, ['requireLocalAuth', 'afterDeviceApproval', ...SIGN_NAMES]), jsonBig(f.names()));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the prompt refused: no "approved" stage, nothing signed or sent',
      out.kind === 'not-approved' && out.message === REFUSED.message && none(f, ['afterDeviceApproval', 'progress:signing', ...SIGN_NAMES]), jsonBig(f.names()));
    f = fakes({ gateRenewal: 'stopped' });
    out = await flow.sendFromSmartAccount({ ...SMART_INPUT, job: RENEW_JOB }, f.effects, f.step, f.progress);
    row('smart (renewal): the renewal gate, after "final", stops it: no "approved" stage, nothing prompted, signed or sent',
      out.kind === 'stopped' && out.gate === 'renewal' && f.names().indexOf('step:final') < f.names().indexOf('gateRenewal') &&
        none(f, ['requireLocalAuth', 'afterDeviceApproval', ...SIGN_NAMES]), jsonBig(f.names()));
    f = fakes({ signWith: new Error('key unavailable') });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: a failed signature is a failure and nothing is submitted', out.kind === 'failed' && none(f, ['sendAa', 'waitForAaReceipt']), jsonBig(f.names()));
    f = fakes({ requireLocalAuth: new Error('prompt unavailable') });
    const thrown = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress).then(() => null, (e) => e);
    row('smart: a device prompt that throws rejects the step, nothing signed (the record holds the old handler doing the same)',
      thrown instanceof Error && thrown.message === 'prompt unavailable' && none(f, ['afterDeviceApproval', ...SIGN_NAMES]), jsonBig(f.names()));
  });

  // After an included step.
  await run('after', async () => {
    const stale = (done, q) => flow.staleAfter(done)(q);
    const p0 = { ...PREPARE_JOB, prepareIndex: 0 };
    const p1 = { ...PREPARE_JOB, prepareIndex: 1 };
    row('after a step: the chain still shows a prepare call as not done while it counts no more than that call, and a register while it is ready or waiting, and a reverse record while it is to send',
      stale(p0, { kind: 'prepare', next: 0 }) && !stale(p0, { kind: 'prepare', next: 1 }) && stale(p1, { kind: 'prepare', next: 1 }) && !stale(p1, { kind: 'prepare', next: 2 }) &&
        stale({ ...PREPARE_JOB, prepareIndex: null }, { kind: 'prepare', next: 3 }) && !stale(p0, { kind: 'wait' }) &&
        stale(REGISTER_JOB, { kind: 'ready' }) && stale(REGISTER_JOB, { kind: 'wait' }) && !stale(REGISTER_JOB, { kind: 'reverse' }) &&
        stale({ ...REGISTER_JOB, kind: 'reverse' }, { kind: 'reverse' }) && !stale({ ...REGISTER_JOB, kind: 'reverse' }, { kind: 'done' }) && !stale(REVOKE_JOB, { kind: 'ready' }));
    let f = fakes({ readHandleProgress: { kind: 'prepare', next: 1, done: 1 } });
    let out = await flow.readAfterStep({ done: { ...p0, record: OTHER_REC }, record: REC, url: QUOTED_URL }, f.effects);
    row('after a step: the progress of the record handed in, read through the endpoint of the send until it shows the step',
      out.kind === 'read' && out.progress?.next === 1 && flowsTo(f, ['transportFor', 'readProgressUntil', 'readHandleProgress']) &&
        f.call('transportFor')?.[1] === QUOTED_URL && f.call('readHandleProgress')?.[1] === `#node:${QUOTED_URL}` && f.call('readHandleProgress')?.[2] === REC,
      jsonBig(f.log));
    f = fakes({ readHandleProgress: { kind: 'prepare', next: 0, done: 0 } });
    out = await flow.readAfterStep({ done: p0, record: REC, url: QUOTED_URL }, f.effects);
    row('after a step: a read that still shows the step as not done is "not seen"', out.kind === 'not-seen', jsonBig(out));
    f = fakes({ readProgressUntil: new Error('every read failed') });
    out = await flow.readAfterStep({ done: p0, record: REC, url: QUOTED_URL }, f.effects);
    row('after a step: reads that all fail are a failure', out.kind === 'failed' && out.error.message === 'every read failed', jsonBig(out));

    f = fakes({ preflightRenewal: { kind: 'ok', via: 'eth_simulateV1' } });
    out = await flow.readAfterRenewalApproval({ plan: RENEWAL, url: QUOTED_URL }, f.effects);
    const pre = f.call('preflightRenewal');
    row("after a renewal's approval: the renewal's own transaction pre-flighted from the payer through the endpoint of the send, read again until it passes",
      out.kind === 'renew-ready' && out.renewCalls === RENEWAL.sends[1] && out.via === 'eth_simulateV1' &&
        pre?.[1] === `#node:${QUOTED_URL}` && pre?.[2] === PAYER && pre?.[3] === RENEWAL.sends[1],
      jsonBig(pre));
    f = fakes({ preflightRenewal: { kind: 'reverted', reason: 'no allowance' } });
    out = await flow.readAfterRenewalApproval({ plan: RENEWAL, url: QUOTED_URL }, f.effects);
    row("after a renewal's approval: a pre-flight that never passes is refused, with the pre-flight", out.kind === 'refused' && out.preflight?.kind === 'reverted', jsonBig(out));
    f = fakes({ readProgressUntil: new Error('every read failed') });
    out = await flow.readAfterRenewalApproval({ plan: RENEWAL, url: QUOTED_URL }, f.effects);
    row("after a renewal's approval: reads that all fail are a failure", out.kind === 'failed', jsonBig(out));

    f = fakes({});
    out = await flow.readRenewalResult({ plan: RENEWAL, txid: '0xrenewtx', url: QUOTED_URL }, f.effects);
    const res = f.call('readHandleRenewalResult');
    row("after the renewal: the registry and the receipt of the renewal's transaction read through the endpoint of the send until the expiry is extended",
      out.kind === 'renewed' && res?.[1] === `#node:${QUOTED_URL}` && res?.[2] === RENEWAL.plan && res?.[3] === '0xrenewtx', jsonBig(res));
    f = fakes({ readHandleRenewalResult: { result: { extended: false }, logged: { amount: 1n } } });
    out = await flow.readRenewalResult({ plan: RENEWAL, txid: '0xrenewtx', url: QUOTED_URL }, f.effects);
    row('after the renewal: an expiry not yet extended is "not seen", whatever the receipt logs', out.kind === 'not-seen', jsonBig(out));
    f = fakes({ readProgressUntil: new Error('every read failed') });
    out = await flow.readRenewalResult({ plan: RENEWAL, txid: '0xrenewtx', url: QUOTED_URL }, f.effects);
    row('after the renewal: reads that all fail are a failure', out.kind === 'failed', jsonBig(out));
  });

  // The form, the review and the card.
  await run('form', async () => {
    const CHECK_INPUT = { label: 'bob', owner: OWNER, ownerLabel: 'Account 1 0x5aAe', owners: [{ address: RECORD_SIGNER, kind: 'regular' }, { address: RECORD_OWNER, kind: 'smart' }] };
    let f = fakes({});
    let out = await flow.checkName(CHECK_INPUT, f.effects, f.progress);
    row('check: the name quoted for the owner chosen, with its label, through the endpoint of now',
      out.kind === 'quoted' && out.quoted === QUOTED && flowsTo(f, ['progress:checking', 'currentEndpoint', 'transportFor', 'quoteHandle']) &&
        f.call('transportFor')?.[1] === NODE_URL && f.call('quoteHandle')?.[1] === `#node:${NODE_URL}` &&
        jsonBig(f.call('quoteHandle')?.[2]) === jsonBig({ label: 'bob', owner: OWNER, ownerLabel: 'Account 1 0x5aAe' }),
      jsonBig(f.log));
    const unavailable = Object.assign(new Error('taken'), { reason: 'unavailable' });
    f = fakes({ quoteHandle: unavailable });
    out = await flow.checkName(CHECK_INPUT, f.effects, f.progress);
    row("check: a name that is not available, held by one of this wallet's accounts, is that name, read through the same endpoint",
      out.kind === 'owned' && out.owned === OWNED && f.call('readOwnedHandle')?.[1] === `#node:${NODE_URL}` && f.call('readOwnedHandle')?.[2] === 'bob' && f.call('readOwnedHandle')?.[3] === CHECK_INPUT.owners,
      jsonBig(f.call('readOwnedHandle')));
    f = fakes({ quoteHandle: unavailable, readOwnedHandle: null });
    out = await flow.checkName(CHECK_INPUT, f.effects, f.progress);
    row('check: a name that is not available and not held here is refused with the quote\'s error', out.kind === 'refused' && out.error === unavailable, jsonBig(out));
    f = fakes({ quoteHandle: unavailable, readOwnedHandle: new Error('read failed') });
    out = await flow.checkName(CHECK_INPUT, f.effects, f.progress);
    row("check: when reading who holds it fails, the quote's refusal stands", out.kind === 'refused' && out.error === unavailable, jsonBig(out));
    const short = Object.assign(new Error('not enough USDC'), { reason: 'insufficient' });
    f = fakes({ quoteHandle: short });
    out = await flow.checkName(CHECK_INPUT, f.effects, f.progress);
    row('check: another refusal reads nobody\'s holding', out.kind === 'refused' && out.error === short && none(f, ['readOwnedHandle']), jsonBig(f.names()));
    f = fakes({ currentEndpoint: unavailable });
    out = await flow.checkName(CHECK_INPUT, f.effects, f.progress);
    row('check: with no endpoint read, nobody\'s holding is read either', out.kind === 'refused' && none(f, ['readOwnedHandle', 'quoteHandle']), jsonBig(f.names()));

    f = fakes({});
    out = await flow.storeRegistration({ quoted: QUOTED, signer: RECORD_SIGNER, ownerKind: 'smart' }, f.effects);
    row('prepare: the registration planned for the quote, the signer and the owner chosen, and its record stored before anything else',
      out.kind === 'stored' && out.record === REC && flowsTo(f, ['newHandlePlan', 'saveRecord']) &&
        jsonBig(f.call('newHandlePlan')?.[1]) === jsonBig({ quoted: QUOTED, signer: RECORD_SIGNER, ownerKind: 'smart' }) && f.call('saveRecord')?.[1] === REC,
      jsonBig(f.log));
    f = fakes({ saveRecord: new Error('storage full') });
    out = await flow.storeRegistration({ quoted: QUOTED, signer: RECORD_SIGNER, ownerKind: 'smart' }, f.effects);
    row('prepare: a record that cannot be stored is a failure', out.kind === 'failed' && out.error.message === 'storage full', jsonBig(out));

    f = fakes({});
    out = await flow.nextStepOf({ record: REC, url: QUOTED_URL }, f.effects);
    row("the card: the record's progress read through the endpoint given; when ready to register, its pre-flight first",
      out.kind === 'progress' && out.progress?.kind === 'ready' && flowsTo(f, ['transportFor', 'readHandleProgress', 'preflightRegister']) &&
        f.call('transportFor')?.[1] === QUOTED_URL && f.call('readHandleProgress')?.[2] === REC && f.call('preflightRegister')?.[1] === `#node:${QUOTED_URL}` && f.call('preflightRegister')?.[2] === REC,
      jsonBig(f.log));
    f = fakes({ readHandleProgress: { kind: 'prepare', next: 1, done: 1 } });
    out = await flow.nextStepOf({ record: REC, url: QUOTED_URL }, f.effects);
    row('the card: a step that is not the registration has no pre-flight', out.kind === 'progress' && none(f, ['preflightRegister']), jsonBig(f.names()));
    f = fakes({ preflightRegister: { kind: 'too-new' } });
    out = await flow.nextStepOf({ record: REC, url: QUOTED_URL }, f.effects);
    row('the card: a pre-flight that says "too new" is a wait', out.kind === 'recheck', jsonBig(out));
    f = fakes({ preflightRegister: { kind: 'taken' } });
    out = await flow.nextStepOf({ record: REC, url: QUOTED_URL }, f.effects);
    row('the card: a pre-flight that refuses is refused, with the pre-flight', out.kind === 'refused' && out.preflight?.kind === 'taken', jsonBig(out));
    f = fakes({ readHandleProgress: new Error('node down') });
    out = await flow.nextStepOf({ record: REC, url: QUOTED_URL }, f.effects);
    row('the card: a progress that cannot be read is a failure', out.kind === 'failed', jsonBig(out));

    f = fakes({});
    out = await flow.reviewRenewal({ owned: OWNED, payerLabel: 'Smart account 0xBfC9' }, f.effects, f.progress);
    const q = f.call('quoteHandleRenewal');
    row('renew: the renewal quoted for the account that holds the name, planned for it and its kind, and pre-flighted from it through the endpoint of now; the endpoint kept with the review',
      out.kind === 'ready' && out.renewal?.url === NODE_URL && out.renewal?.owned === OWNED && out.renewal?.plan === RENEWAL &&
        flowsTo(f, ['progress:checking', 'currentEndpoint', 'transportFor', 'quoteHandleRenewal', 'planHandleRenewal', 'preflightRenewal']) &&
        q?.[1] === `#node:${NODE_URL}` && jsonBig(q?.[2]) === jsonBig({ label: 'bob', payer: PAYER, payerLabel: 'Smart account 0xBfC9' }) &&
        f.call('planHandleRenewal')?.[2] === PAYER && f.call('planHandleRenewal')?.[3] === 'smart' && f.call('preflightRenewal')?.[2] === PAYER,
      jsonBig(f.log));
    row('renew: with no allowance in place, the approval and the renewal are pre-flighted together', f.call('preflightRenewal')?.[3] === RENEWAL.plan.renew.calls, jsonBig(f.call('preflightRenewal')?.[3]));
    f = fakes({ quoteHandleRenewal: RENEW_QUOTED(3_000_000n) });
    await flow.reviewRenewal({ owned: OWNED, payerLabel: 'Smart account 0xBfC9' }, f.effects, f.progress);
    row('renew: with an allowance that covers the price exactly, the renewal alone is pre-flighted',
      jsonBig(f.call('preflightRenewal')?.[3]?.map((c) => c.data)) === jsonBig(['0x2d06649b']), jsonBig(f.call('preflightRenewal')?.[3]));
    f = fakes({ quoteHandleRenewal: new Error('not renewable') });
    out = await flow.reviewRenewal({ owned: OWNED, payerLabel: 'x' }, f.effects, f.progress);
    row('renew: a refused quote is a failure, and nothing is pre-flighted', out.kind === 'failed' && none(f, ['planHandleRenewal', 'preflightRenewal']), jsonBig(f.names()));
  });

  // The table.
  await run('table', async () => {
    const A = flow.HANDLE_PHASE_AFTER;
    row('the phase table: a check leads to the review or back to the main view, a renewal to its review, a quote to its confirm, a signature to its sending view, a step done to the success view',
      A.back === 'main' && A.done === 'success' &&
        A.check.checking === 'checking' && A.check.quoted === 'review' && A.check.owned === 'main' && A.check.refused === 'main' &&
        A.renewReview.checking === 'checking' && A.renewReview.ready === 'renew-review' &&
        A.quote.quoting === 'quoting' && A.quote['aa-ready'] === 'aa-confirm' && A.quote['eoa-ready'] === 'tx-confirm' &&
        A.send.signing === 'tx-sending' && A.smartSend.signing === 'aa-sending',
      jsonBig(A));
  });
  return rows;
}

const FLOW = await import(pathToFileURL(join(APP_ROOT, FLOW_FILE)).href);
const REAL_ROWS = await stepRows(FLOW);
for (const [name, ok, detail] of REAL_ROWS) check(name, ok, detail);

const flowMutants = mutantLoader({ root: APP_ROOT, tag: 'handle-flow' });
/** A mutant of handle-flow.ts, caught when the row named `rowName` fails on it. */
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

const R = {
  quoteSmart: "quote (smart account): one operation for the owner of the moment, of the job's calls, shown to the first call's address, the USDC it takes declared, and nothing of the regular account",
  quoteRegular: "quote (regular account): the endpoint of now, then the job's first call quoted through it for the owner of the moment on the active network; the endpoint kept with the quote",
  authPlain: 'authorize (a job with no gate of its own): the spending limits, then the device prompt titled for the job',
  authGateArgs: 'authorize: the spending limits are asked about the quote on the active network, for the owner as owner and sender, through the endpoint of the send, with no USDC counted for a job that takes none',
  authRefused: 'authorize: the prompt refused: not approved, with its message',
  authOver: 'authorize: over the spending limits: no prompt, and the limits say why themselves (over-limit, no message)',
  registerOrder: 'authorize (register): the register gate first (the progress read again, then the register pre-flight), then the spending limits, then the prompt',
  registerArgs: "authorize (register): the gate is named for the record's name, and both reads go to the record through the endpoint of the send; the USDC the registration takes is counted",
  registerWait: 'authorize (register): the gate reads the wait: a wait, with no spending check and no prompt',
  registerStopped: "authorize (register): the gate stops it: stopped by the register gate with the gate's sentence, no spending check and no prompt",
  renewalOrder: "authorize (renewal): the renewal's pre-flight read again first, then the spending limits, then the prompt",
  renewalArgs: "authorize (renewal): the gate is named for the job's name; the pre-flight is of the job's calls from the payer, through the endpoint of the send; the renewal's price is counted",
  renewalStopped: "authorize (renewal): the gate stops it: stopped by the renewal gate with the gate's sentence, no spending check and no prompt",
  sendOrder: 'send (prepare, transaction 1): the endpoint check, the spending limits, the prompt, then the signature and the send; the hash kept with the record; then the wait',
  sendKept: 'send (prepare, transaction 1): the record kept is the record with the hash of the send, and the job handed back carries it',
  sendArgs: "send: signed by the key of the owner of the moment, under the id of the wallet's key; sent, and waited for, through the endpoint the quote was prepared through",
  smartOrder: 'smart: the fee floor, "final", the spending limits, the device prompt, "approved", then the signature, the submission and the wait for its receipt',
  smartArgs: "smart: the fee floor is checked with the session's bundler and the quote; the submission is a 'handle' operation of the session signed by the owner of the moment under the id of the wallet's key; its receipt waited for two minutes, every three seconds",
  smartGate: "smart: the spending limits are asked about the operation on the active network, for the owner as owner and sender, through the session's endpoint",
  stale: 'after a step: the chain still shows a prepare call as not done while it counts no more than that call, and a register while it is ready or waiting, and a reverse record while it is to send',
  afterRead: 'after a step: the progress of the record handed in, read through the endpoint of the send until it shows the step',
  renewApproval: "after a renewal's approval: the renewal's own transaction pre-flighted from the payer through the endpoint of the send, read again until it passes",
  renewResult: "after the renewal: the registry and the receipt of the renewal's transaction read through the endpoint of the send until the expiry is extended",
  checkQuoted: 'check: the name quoted for the owner chosen, with its label, through the endpoint of now',
  checkOwned: "check: a name that is not available, held by one of this wallet's accounts, is that name, read through the same endpoint",
  store: 'prepare: the registration planned for the quote, the signer and the owner chosen, and its record stored before anything else',
  card: "the card: the record's progress read through the endpoint given; when ready to register, its pre-flight first",
  renewReview: 'renew: the renewal quoted for the account that holds the name, planned for it and its kind, and pre-flighted from it through the endpoint of now; the endpoint kept with the review',
};
const SPENDING_AND_PROMPT = "    if (!withinLimits) return false;\n    const auth = await requireLocalAuth(j.title);\n    if (!auth.ok) prompt.refused = auth.message;\n    return auth.ok;";
const SMART_FLOOR = "  try {\n    await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);\n  } catch (error) {\n    return { kind: 'floor-rose', error };\n  }\n";
for (const [what, pairs, rowName] of [
  // The order of the gates: a gate moved after the device prompt, the prompt removed, a refusal ignored.
  ['the spending limits asked after the device prompt', [
    ['    const outflow = jobUsdcOutflow(j);\n    const withinLimits', "    const auth = await requireLocalAuth(j.title);\n    if (!auth.ok) prompt.refused = auth.message;\n    if (!auth.ok) return false;\n    const outflow = jobUsdcOutflow(j);\n    const withinLimits"],
    [SPENDING_AND_PROMPT, '    if (!withinLimits) return false;\n    return auth.ok;'],
  ], R.authOver],
  ['the device prompt removed', [[SPENDING_AND_PROMPT, '    if (!withinLimits) return false;\n    return true;']], R.authRefused],
  ['the device prompt titled with the name instead of the job\'s title', [['requireLocalAuth(j.title)', 'requireLocalAuth(j.name)']], R.authPlain],
  ['a refused prompt said as the spending limits\' refusal', [["(prompt.refused === null ? { kind: 'over-limit' } :", "(true ? { kind: 'over-limit' } :"]], R.authRefused],
  ['the register gate skipped', [["if (j.kind !== 'register' || !j.record) return", 'if (true) return']], R.registerOrder],
  ['the register gate asked of a prepare job too', [["if (j.kind !== 'register' || !j.record) return", 'if (!j.record) return']], 'authorize (prepare): no register gate, only the spending limits and the prompt'],
  ['the wait read by the register gate ignored', [["  if (outcome.kind === 'wait') return { kind: 'wait' };\n", '']], R.registerWait],
  ['a stop of the register gate ignored', [["  if (outcome.kind === 'stopped') return { kind: 'stopped', gate: 'register', text: outcome.text };\n", '']], R.registerStopped],
  ['the register pre-flight not read again', [['    preflight: () => preflightRegister(node, rec),', "    preflight: async () => ({ kind: 'ok' }),"]], R.registerOrder],
  ['the renewal gate skipped', [["if (j.kind === 'renew' && j.renewal) {", "if (j.kind === 'renew' && false) {"]], R.renewalOrder],
  ['a stop of the renewal gate taken as authorized', [["if (gated.kind === 'stopped') return { kind: 'stopped', gate: 'renewal', text: gated.text };", "if (gated.kind === 'stopped') return { kind: 'authorized' };"]], R.renewalStopped],
  ['a stop of the renewal gate said as the register gate\'s', [["{ kind: 'stopped', gate: 'renewal', text: gated.text }", "{ kind: 'stopped', gate: 'register', text: gated.text }"]], R.renewalStopped],
  ['the endpoint check skipped in the send of the regular account', [["  if (changed) return { kind: 'endpoint-changed', message: changed };\n", '  void changed;\n']], 'send: the endpoint changed: no spending check, nothing prompted, signed or sent'],
  ['a failed simulation not refused in the send of the regular account', [["  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };\n", '']],
    'send: a failed pre-flight simulation, after the endpoint check: no spending check, nothing prompted, signed or sent'],
  ['the gates ignored in the send of the regular account', [["  if (gate.kind !== 'authorized') return gate;\n  progress({ kind: 'signing' });\n  try {\n    const sent", "  void gate;\n  progress({ kind: 'signing' });\n  try {\n    const sent"]],
    'send: the prompt refused: nothing signed or sent'],
  ['the fee floor checked after the device prompt in the smart-account operation', [
    [SMART_FLOOR, ''],
    ['  await afterDeviceApproval(step);\n', `  await afterDeviceApproval(step);\n${SMART_FLOOR}`],
  ], 'smart: the fee floor rose: back before "final", the spending limits and the prompt'],
  ['the "final" stage dropped', [["  step('final');\n", '  void step;\n']], R.smartOrder],
  ['the gates ignored in the smart-account operation', [["  if (gate.kind !== 'authorized') return gate;\n  await afterDeviceApproval(step);", '  void gate;\n  await afterDeviceApproval(step);']],
    'smart: the prompt refused: no "approved" stage, nothing signed or sent'],
  ['the "approved" stage not awaited', [['  await afterDeviceApproval(step);', '  void afterDeviceApproval(step);']],
    'smart: nothing is signed, and the screen does not move on, until the "approved" stage has been drawn (afterDeviceApproval awaited)'],
  ['a receipt with no transaction hash taken as included', [['if (summary.success === true && summary.txHash)', 'if (summary.success === true)']],
    'smart: a receipt with no transaction hash is not taken as included; it is reverted, naming the operation hash'],
  ['a reverted operation with no transaction hash naming nothing', [['hash: summary.txHash ?? userOpHash', "hash: summary.txHash ?? ''"]],
    'smart: a receipt with no transaction hash is not taken as included; it is reverted, naming the operation hash'],
  // What is kept with the record, and when.
  ['the hash of transaction 1 not kept with the record', [['      await saveRecord(updated).catch(() => undefined);\n', '']], R.sendOrder],
  ['the job handed back without the hash', [['      doneJob = { ...job, record: updated };\n', '']], R.sendKept],
  ['the hash kept for transaction 2 too', [['job.prepareIndex === 0 &&', 'job.prepareIndex !== null &&']], 'send (prepare, transaction 2): nothing is kept with the record, and the job handed back is the job sent'],
  ['the hash kept for a new resolver too', [[' && !job.record.deploysResolver', '']], 'send (prepare, a new resolver): nothing is kept with the record'],
  ['a hash that cannot be kept failing the send', [['await saveRecord(updated).catch(() => undefined);', 'await saveRecord(updated);']], 'send (prepare, transaction 1): a hash that cannot be kept does not stop the wait'],
  ['the record never stored', [['    await saveRecord(record);\n', '']], R.store],
  ['a record that cannot be stored taken as stored', [['    await saveRecord(record);', '    await saveRecord(record).catch(() => undefined);']], 'prepare: a record that cannot be stored is a failure'],
  ['the registration planned for the regular account whatever the owner chosen', [['ownerKind: input.ownerKind })', "ownerKind: 'regular' })"]], R.store],
  // The other account.
  ['the smart-account operation prepared for the payer of a renewal instead of the owner of the moment', [['await prepareAaCalls(bundle, owner, job.calls,', "await prepareAaCalls(bundle, job.renewal?.plan.payer ?? '', job.calls,"]], R.quoteSmart],
  ['a renewal batch from another sender than the payer accepted', [["      if (job.renewal && q.sender.toLowerCase() !== job.renewal.plan.payer.toLowerCase()) return { kind: 'wrong-payer' };\n", '']],
    'quote (renewal from the smart account): a batch that would come from another account than the payer is refused'],
  ['the payer compared with its case', [['q.sender.toLowerCase() !== job.renewal.plan.payer.toLowerCase()', 'q.sender !== job.renewal.plan.payer']],
    'quote (renewal from the smart account): the payer written in another case is the same account, and the batch declares the renewal price'],
  ['the spending limits told another sender than the owner', [['      from: input.owner,\n      quote: input.quote,', '      from: input.usdcAddress,\n      quote: input.quote,']], R.authGateArgs],
  ["the renewal's pre-flight from the owner of the moment instead of the payer", [['preflightRenewal(node, payer, j.calls)', 'preflightRenewal(node, input.owner, j.calls)']], R.renewalArgs],
  ["the renewal's pre-flight of the plan's calls instead of the job's", [['preflightRenewal(node, payer, j.calls)', 'preflightRenewal(node, payer, j.renewal.plan.renew.calls)']], R.renewalArgs],
  ['the renewal after its approval pre-flighted from another account', [['preflightRenewal(node, plan.plan.payer, renewCalls)', "preflightRenewal(node, '', renewCalls)"]], R.renewApproval],
  ['the renewal after its approval: the approval pre-flighted instead', [['const renewCalls = plan.sends[1]!;', 'const renewCalls = plan.sends[0]!;']], R.renewApproval],
  ['a renewal pre-flight that never passes taken as passed', [["  if (read.progress.kind !== 'ok') return { kind: 'refused', preflight: read.progress };\n", '']],
    "after a renewal's approval: a pre-flight that never passes is refused, with the pre-flight"],
  ['the name quoted for the first account of the wallet instead of the owner chosen', [['{ label: input.label, owner: input.owner, ownerLabel: input.ownerLabel }', '{ label: input.label, owner: input.owners[0]!.address, ownerLabel: input.ownerLabel }']], R.checkQuoted],
  ["the holder read among no accounts", [['readOwnedHandle(transportFor(checkUrl), input.label, input.owners)', 'readOwnedHandle(transportFor(checkUrl), input.label, [])']], R.checkOwned],
  ['a name held here not taken as held', [["        if (mine) return { kind: 'owned', owned: mine };\n", '        void mine;\n']], R.checkOwned],
  ['the holder read for any refusal', [["?.reason === 'unavailable' && checkUrl", '?.reason !== undefined && checkUrl']], "check: another refusal reads nobody's holding"],
  ['the renewal quoted with the label as the payer', [['{ label: o.label, payer: o.owner, payerLabel: input.payerLabel }', '{ label: o.label, payer: input.payerLabel, payerLabel: input.payerLabel }']], R.renewReview],
  ['the renewal planned for the regular account whatever holds it', [['planHandleRenewal(quoted, o.owner, o.ownerKind)', "planHandleRenewal(quoted, o.owner, 'regular')"]], R.renewReview],
  ['the renewal pre-flighted alone only when the allowance is above the price', [['quoted.allowance >= quoted.quote.total ?', 'quoted.allowance > quoted.quote.total ?']],
    'renew: with an allowance that covers the price exactly, the renewal alone is pre-flighted'],
  ['the review of a renewal kept without its endpoint', [['preflight, url: start.url }', "preflight, url: '' }"]], R.renewReview],
  // The other network or key.
  ["the regular account's quote asked on the network of the wallet's key", [['call.value, call.data, input.caip2)', "call.value, call.data, 'eip155:1')"]], R.quoteRegular],
  ['the send of the regular account signed under the active network', [['signWith(input.chainId, input.owner, (signer) => sendEvm(sendUrl,', 'signWith(input.caip2, input.owner, (signer) => sendEvm(sendUrl,']], R.sendArgs],
  ['the smart-account operation signed under the active network', [['const { userOpHash } = await signWith(input.chainId,', 'const { userOpHash } = await signWith(input.caip2,']], R.smartArgs],
  // The other endpoint.
  ['the regular quote prepared through another endpoint than the one of now', [['prepareEvmSend(start.url,', "prepareEvmSend('https://quoted.example/rpc',"]], R.quoteRegular],
  ['the send through the endpoint of now instead of the one it was prepared through', [['sendEvm(sendUrl, signer, eoaQuote, input.explorerTxBase)', "sendEvm('https://node.example/rpc', signer, eoaQuote, input.explorerTxBase)"]], R.sendArgs],
  ['the wait through another endpoint than the send', [['waitForTx(transportFor(sendUrl), sent.txid)', "waitForTx(transportFor('https://node.example/rpc'), sent.txid)"]], R.sendArgs],
  ['the register gate reading through another endpoint than the send', [['  const node = transportFor(input.sendUrl);\n  const outcome = await gateRegister({', "  const node = transportFor('https://node.example/rpc');\n  const outcome = await gateRegister({"]], R.registerArgs],
  ["the smart-account operation's spending limits given another endpoint than the session's", [['quote: aaQuote, sendUrl: input.url,', "quote: aaQuote, sendUrl: 'https://node.example/rpc',"]], R.smartGate],
  // The amounts, tokens and the rest of what is handed on.
  ['the USDC of a registration not counted by the spending limits', [['...(outflow !== null ? { quoteOutflows:', '...(outflow === null ? { quoteOutflows:']], R.registerArgs],
  ['the USDC counted under another token', [['quoteOutflows: [{ token: input.usdcAddress, amount: outflow }]', 'quoteOutflows: [{ token: input.owner, amount: outflow }]']], R.registerArgs],
  ['the USDC the operation takes declared for another contract', [['tokenSpend: { contract: input.usdc.address, amount: outflow,', 'tokenSpend: { contract: job.calls[0]!.to, amount: outflow,']], R.quoteSmart],
  ['the operation shown to the owner instead of the first call', [['displayTo: job.calls[0]!.to,', 'displayTo: owner,']], R.quoteSmart],
  ["the smart-account submission without the 'handle' kind", [["sendAa(bundle, signer, aaQuote, { kind: 'handle' })", "sendAa(bundle, signer, aaQuote, { kind: 'other' } as never)"]], R.smartArgs],
  ['the receipt waited for a shorter time', [['{ timeoutMs: 120_000, pollMs: 3_000 }', '{ timeoutMs: 60_000, pollMs: 3_000 }']], R.smartArgs],
  ['a prepare call counted as done one read too early', [['q.next <= done.prepareIndex', 'q.next < done.prepareIndex']], R.stale],
  ['a register still waiting taken as done', [["(q.kind === 'ready' || q.kind === 'wait')", "(q.kind === 'ready')"]], R.stale],
  ['the progress read after a step of the job\'s record instead of the record handed in', [['readProgressUntil(() => readHandleProgress(node, input.record), stale)', 'readProgressUntil(() => readHandleProgress(node, input.done.record!), stale)']], R.afterRead],
  ['a read after a step that is still stale taken as read', [["    if (read.stale) return { kind: 'not-seen' };\n    return { kind: 'read', progress: read.progress };", "    return { kind: 'read', progress: read.progress };"]],
    'after a step: a read that still shows the step as not done is "not seen"'],
  ['the renewal read back under the endpoint instead of its transaction', [['readHandleRenewalResult(node, input.plan.plan, input.txid)', 'readHandleRenewalResult(node, input.plan.plan, input.url)']], R.renewResult],
  ['the renewal taken as seen when the receipt logs it, whatever the registry says', [['(o) => !o.result.extended', '(o) => !o.logged']], 'after the renewal: an expiry not yet extended is "not seen", whatever the receipt logs'],
  ['the register pre-flight skipped on the card', [["    if (p.kind === 'ready') {", "    if (p.kind === 'never') {"]], R.card],
  ['a "too new" pre-flight on the card said as a refusal', [["      if (pre.kind === 'too-new') return { kind: 'recheck' };\n", '']], 'the card: a pre-flight that says "too new" is a wait'],
  ['a refusing pre-flight on the card ignored', [["      if (pre.kind !== 'ok') return { kind: 'refused', preflight: pre };\n", '']], 'the card: a pre-flight that refuses is refused, with the pre-flight'],
  ["a phase of the flow's table changed: a step done leads to the main view", [["  done: 'success',", "  done: 'main',"]],
    'the phase table: a check leads to the review or back to the main view, a renewal to its review, a quote to its confirm, a signature to its sending view, a step done to the success view'],
]) {
  await flowMutant(what, pairs, rowName);
}

// ---------------------------------------------------------------------------
// 4. What handle-flow.ts loads and reaches
// ---------------------------------------------------------------------------

console.log('\ncheck-handle-flow: 4. handle-flow.ts loads and reaches nothing of React Native, AsyncStorage, the key vault or the device prompt');
{
  const NATIVE = /^(react-native|@react-native-async-storage\/async-storage|expo-secure-store|expo-local-authentication)(\/|$)/;
  // The wallet provider is WalletContext.tsx and the hooks it is composed of (wallet-provider-source.mjs).
  const VAULT_FILES = ['src/wallet/storage.ts', 'src/wallet/store-keys.ts', 'src/wallet/biometric.ts', ...WALLET_PROVIDER_FILES];
  // Loading handle-flow.ts loads nothing: its import closure (every file it imports at run time, and every file those
  // import) is the file itself, with no package. Its type imports are erased.
  const closureOf = (q) => q.importClosure(FLOW_FILE);
  const c = closureOf(appSource);
  check('handle-flow.ts loads nothing at run time: its import closure is the file itself, with no package and no dynamic load',
    json(c.files) === json([FLOW_FILE]) && c.packages.length === 0 && c.dynamic.length === 0 && c.unresolved.length === 0, json(c));
  const helperImport = appSource.withOverlay({
    'src/screens/handle/moved-call-mutant.ts': "import { readPhrase } from '../../wallet/storage';\nexport const moved = readPhrase;\n",
    [FLOW_FILE]: appSource.withCallInjected(FLOW_FILE, null, { importLine: "import { moved } from './moved-call-mutant';", statement: 'void moved;' }),
  });
  check('mutant caught: storage.ts imported by a new file that handle-flow.ts imports', closureOf(helperImport).files.includes('src/wallet/storage.ts'));
  const nativeImport = appSource.withOverlay({ [FLOW_FILE]: `import { Alert } from 'react-native';\n${readApp(FLOW_FILE)}` });
  check('mutant caught: handle-flow.ts importing react-native', closureOf(nativeImport).packages.some((p) => NATIVE.test(p.module)), json(closureOf(nativeImport).packages));
  // Every effect handle-flow.ts uses comes in as a parameter (the list "handle: handle-flow.ts" names each one);
  // nothing it runs, in itself or in any app file it calls, reaches React Native, AsyncStorage, the secure store, the
  // device prompt's module or the key vault.
  const rows = reachCheckRows(appSource, {
    label: 'handle-flow.ts: no React Native, AsyncStorage, key vault or device prompt',
    rel: FLOW_FILE,
    forbidden: (n) => NATIVE.test(n) || /^(readPhrase|loadMnemonic|mnemonicToSeed|readSecureItem|AsyncStorage)$/.test(n),
    forbiddenFile: (f) => VAULT_FILES.includes(f),
    mutant: [
      { name: 'Alert', from: 'react-native', call: (n) => `${n}.alert('x')` },
      { name: 'requireLocalAuth', from: '../../wallet/biometric', call: (n) => `${n}('x')` },
      { name: 'readPhrase', from: '../../wallet/storage', call: (n) => `${n}('x')` },
    ],
    expected: blindSpotList('handle: handle-flow.ts'),
    listName: '"handle: handle-flow.ts"',
  });
  for (const [name, ok, detail] of rows) check(name, ok, detail);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
