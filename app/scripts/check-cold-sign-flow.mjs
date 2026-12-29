// Entirely OFFLINE: the Cold sign screen's flow, held to a record of what the
// screen did before its flow was separated from its layout.
//
// The screen serves a WATCH-ONLY account: it prepares a send exactly as the
// Send screen does, shows the unsigned transaction (or the smart account's
// operation) as QR codes for an off-line signer, reads the signature back by
// scan or paste, checks it against the request it stored, and only then
// broadcasts it; with a pending transaction's hash it speeds that
// transaction up or cancels it the same way. No path of the screen signs on
// the phone: the signature always comes from the off-line signer. The flow
// (the phase type, the transitions and each step that has an effect) lives
// in src/screens/coldSign/cold-sign-flow.ts, plain TypeScript that receives
// every effect it uses; src/screens/coldSign/useColdSignFlow.ts binds it to
// React state and supplies the real effects; src/screens/ColdSignScreen.tsx
// lays the views out.
//
//   0. The rules of the helper's stand-in React and loader, on which the
//      record rests (flow-trace-probe.mjs). When one does not hold, the rest
//      of this suite is not run.
//   1. The record (fixtures/cold-sign-trace-before.json): the screen run under
//      Node by cold-sign-trace.mjs (Cold sign's table on flow-trace.mjs; see
//      the headers of both), scenario by scenario, from the tree before the
//      flow was separated. Every scenario of the current tree must give the
//      same trace: every call of the wallet, the endpoint, the quotes, the
//      spending limits, the pending registry, the smart account, the sends
//      and the alerts, in order and with its arguments; every state set, in
//      order and with its value; the timers; the headers and buttons of the
//      view the person lands on after each step, the renders it took, and
//      what the view draws (every element and the props it is given, the
//      bytes of the QR codes among them). The scenarios include the screen
//      closed while a call is held and the call answering afterwards, so a
//      late answer applied to a closed screen shows. Then, by behaviour, in
//      every scenario: nothing signs on the phone (no call of the wallet's
//      signer, the device prompt or the stage after it, and no scenario
//      stopped by a load: the key vault has no stand-in), with mutants that
//      hand the regular path a signer or a device prompt, each failing that
//      line.
//   2. The helper's own rules (its refusal of an import it has no stand-in
//      for), the world's values kept apart, the one presenter, and mutants of
//      the screen's files caught by the record: every guard that decides
//      whether a late answer is applied, every branch of the error wording,
//      every value the screen hands to the hook and the steps, the order of
//      the gates, the two paths handed in place of one another, and the
//      account and network of the review handed where those of the moment
//      are.
//   3. Each step function of cold-sign-flow.ts run with recording fakes whose
//      confusable arguments have distinct values, with planted mutants of
//      cold-sign-flow.ts, each caught by a named line.
//   4. cold-sign-flow.ts loads nothing and reaches nothing of React Native,
//      AsyncStorage, the key vault, the device prompt or the signer, with
//      mutants.
//
// A mutant that cannot be built is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-cold-sign-flow.mjs
//
// The record was taken from the tree before the flow was separated with
//
//   node scripts/check-cold-sign-flow.mjs --record
//
// which refuses a tree that has src/screens/coldSign/cold-sign-flow.ts. It is
// not brought up to date from a later tree: a change of what the screen does
// is a change of the record, made and reviewed on its own.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { APP_ROOT, appSource, blindSpotList, reachCheckRows } from './source-query.mjs';
import { WALLET_PROVIDER_FILES } from './wallet-provider-source.mjs';
import { scenarioConfusableProblems } from './flow-trace.mjs';
import * as FLOW_TRACE from './flow-trace.mjs';
import { probeRows } from './flow-trace-probe.mjs';
import { COLD_SIGN_WORLD_RULE, runScenario, scenarios, screenFilesLoaded } from './cold-sign-trace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'cold-sign-trace-before.json');
const FLOW_FILE = 'src/screens/coldSign/cold-sign-flow.ts';
const HOOK_FILE = 'src/screens/coldSign/useColdSignFlow.ts';
const SCREEN_FILE = 'src/screens/ColdSignScreen.tsx';
const json = (v) => JSON.stringify(v);
const readApp = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');
const jsonBig = (v) => JSON.stringify(v ?? null, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x instanceof Uint8Array ? `bytes:${Buffer.from(x).toString('hex')}` : x));

/** The traces of every scenario of a tree (with `overlay` texts in place of files). */
async function tracesOf(overlay = null) {
  const out = {};
  for (const [name, scenario] of Object.entries(scenarios())) out[name] = await runScenario(scenario, { overlay });
  return out;
}

// The scenarios whose recorded trace holds an unhandled rejection: the old
// handlers let a spending check that throws escape (the check is asked outside
// their try, and each is called as `void handler()`, the smart account's under
// `void prePrompt.guard.run`).
const EXPECTED_UNHANDLED = new Set(['regular: the spending check throws', 'smart: the spending check throws']);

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

console.log("check-cold-sign-flow: 0. the rules of the helper's stand-in React and loader, on which the record rests");
const RULES = await probeRows(FLOW_TRACE);
for (const [name, ok, detail] of RULES) check(`the helper's rule: ${name}`, ok, detail);
if (RULES.some(([, ok]) => !ok)) {
  check('the record is compared only through a helper that keeps the rules above', false, 'the rest of this suite was not run');
  console.log(`\ncheck-cold-sign-flow: ${passed} passed, ${failed} failed`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 1. The record
// ---------------------------------------------------------------------------

console.log('\ncheck-cold-sign-flow: 1. every scenario as recorded before the flow was separated; nothing signs on the phone');
const RECORD = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')).scenarios;
const NOW = await tracesOf();
check('the record and the scenarios name the same scenarios', json(Object.keys(RECORD)) === json(Object.keys(NOW)),
  `record ${Object.keys(RECORD).length}, scenarios ${Object.keys(NOW).length}`);
for (const [name, want] of Object.entries(RECORD)) {
  const got = NOW[name] ?? [];
  check(`as recorded: ${name}`, firstDifference(want, got) === '', firstDifference(want, got));
}
{
  // The record holds an unhandled rejection only where the old handlers let a throwing spending check escape.
  const unhandled = Object.entries(RECORD).filter(([, t]) => t.some((e) => e[0] === 'unhandled rejection')).map(([name]) => name);
  check(`the record holds an unhandled rejection in exactly the ${EXPECTED_UNHANDLED.size} scenarios where the spending check throws`,
    json(unhandled.sort()) === json([...EXPECTED_UNHANDLED].sort()), json(unhandled));
}

// Nothing signs on the phone, on any path, held by behaviour over every scenario.
const SIGNER_CALLS = ['signWith', 'requireLocalAuth', 'afterDeviceApproval'];
const BROADCASTS = ['sendEvmWithSignature', 'sendEvmReplacementWithSignature', 'submitColdAa'];
/** The scenarios of `traces` in which the phone signs or prompts, or which did not run, as lines. */
function signingProblems(traces) {
  const out = [];
  for (const [name, t] of Object.entries(traces)) {
    const stopped = t.find((e) => e[0] === 'error');
    if (stopped) out.push(`${name}: did not run (${json(stopped).slice(0, 160)})`);
    for (const e of t) if (e[0] === 'call' && SIGNER_CALLS.includes(e[1])) out.push(`${name}: ${e[1]} called`);
  }
  return out;
}
const NO_SIGNER = 'NOTHING SIGNS ON THE PHONE: in every scenario of every path (the regular path from the form to the broadcast of what was scanned back, the replacement, the smart account), no call of the wallet\'s signer (signWith), the device prompt (requireLocalAuth) or the stage after it (afterDeviceApproval), and every scenario ran (an import of the key vault, which has no stand-in, stops every run)';
{
  const problems = signingProblems(NOW);
  const regular = Object.entries(NOW).filter(([name, t]) => /^(regular|replace|closed): /.test(name) && t.some((e) => e[0] === 'call' && BROADCASTS.slice(0, 2).includes(e[1])));
  const smart = Object.entries(NOW).filter(([, t]) => t.some((e) => e[0] === 'call' && e[1] === 'submitColdAa'));
  check(NO_SIGNER, problems.length === 0 && regular.length >= 10 && smart.length >= 5,
    `${problems.slice(0, 3).join('; ')} (scenarios that broadcast on the regular path ${regular.length}, that submit from the smart account ${smart.length})`);
}

// ---------------------------------------------------------------------------
// 2. The helper's own rules, the world's values, and mutants of the screen's files
// ---------------------------------------------------------------------------

console.log("\ncheck-cold-sign-flow: 2. the helper's rules; the world's values kept apart; the presenter; mutants of the screen's files caught by the record");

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

/** The overlay of a mutant over several files: { rel: [[from, to], ...] }; null with the reason when an anchor is lost. */
function overlayOf(edits) {
  const overlay = {};
  for (const [rel, pairs] of Object.entries(edits)) {
    const { text, why } = applyPairs(rel, readApp(rel), pairs);
    if (text === null) return { overlay: null, why };
    overlay[rel] = text;
  }
  return { overlay, why: '' };
}

/**
 * A mutant of the screen's files ({ rel: pairs }), caught when a scenario of
 * `names` differs from the record. A mutant that does not load is not a
 * catch: its trace is a load error, which fails this line.
 */
async function screenMutant(what, edits, names) {
  const name = `MUTANT (${what}) is caught by the record`;
  const { overlay, why } = overlayOf(edits);
  if (overlay === null) {
    check(name, false, why);
    return;
  }
  let diffs;
  try {
    diffs = await differing(overlay, names);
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
  const firstEventWith = async (line) => (await runScenario(scenarios()['form: mounted on Ethereum Sepolia'], { overlay: { [HOOK_FILE]: `${line}\n${readApp(HOOK_FILE)}` } }))[0];
  const noStandIn = await firstEventWith("import { readPhrase } from '../../wallet/storage';");
  check('the helper refuses an import it has no stand-in for (the key vault, imported by the hook)',
    noStandIn[0] === 'error' && /no stand-in for the module src\/wallet\/storage\.ts/.test(noStandIn[1]), json(noStandIn));
  const noName = await firstEventWith("import { notAFunctionOfColdSigning } from '../../wallet/cold-signing';");
  check('the helper refuses a name its stand-in does not have', noName[0] === 'error' && /has no notAFunctionOfColdSigning/.test(noName[1]), json(noName));
  const nowhere = await firstEventWith("import { x } from '../../wallet/no-such-module';");
  check('the helper refuses an import that does not resolve', nowhere[0] === 'error' && /does not resolve/.test(nowhere[1]), json(nowhere));
}
{
  // The values of the world that a step could pass in place of one another (the watched addresses, the stranger,
  // the smart account, the recipient, USDC; the networks and the key's id; the endpoints; the amounts and fees) are
  // distinct in every world the scenarios make, so a swap of one for another shows in the record.
  const problems = scenarioConfusableProblems(COLD_SIGN_WORLD_RULE, scenarios());
  check("the world's confusable values are distinct in every scenario (COLD_SIGN_WORLD_RULE)", problems.length === 0, problems.slice(0, 5).join('; '));
}
{
  // React Native renders a state set made after an await on a later task, so two sets with only microtasks between
  // them land in one render, and a task between them gives two. The steps of the flow add awaits between a call and
  // the sets that follow it; the record holds the render counts, so a task would show and a microtask does not.
  const REGULAR_DONE = 'regular: review, show, scan, broadcast, the explorer and Done';
  const SETS = '        setResult(outcome.sent);\n        setPhase(AFTER.broadcast.sent);';
  const withHop = (hop) => applyPairs(HOOK_FILE, readApp(HOOK_FILE), [[SETS, SETS.replace('\n        setPhase(', `\n        await ${hop};\n        setPhase(`)]]).text;
  const micro = withHop('Promise.resolve()');
  const macro = withHop('new Promise((r) => setImmediate(r))');
  const microDiffs = micro === null ? ['mutant not built'] : await differing({ [HOOK_FILE]: micro }, [REGULAR_DONE]);
  check("the helper's rule: a set after one more microtask lands in the same render (no difference)", microDiffs.length === 0, microDiffs[0]);
  const macroDiffs = macro === null ? [] : await differing({ [HOOK_FILE]: macro }, [REGULAR_DONE]);
  check("the helper's rule: a set after another task is another render (a difference)", macroDiffs.length > 0, macro === null ? 'mutant not built' : 'no difference');
}

// The signer: a mutant that hands the regular path (or any path) a signer or the device prompt, or calls one, fails
// the line above, named, over every scenario.
async function signerMutant(what, edits) {
  const name = `MUTANT (${what}) fails "${NO_SIGNER.slice(0, 40)}…"`;
  const { overlay, why } = overlayOf(edits);
  if (overlay === null) {
    check(name, false, why);
    return;
  }
  const problems = signingProblems(await tracesOf(overlay));
  check(name, problems.length > 0, problems[0] ?? 'nothing signed or prompted in any scenario');
}
const WALLET_LINE = '  const { accounts, activeAccount } = useWallet();';
const BINDER_LINE = '    bindColdSignActions(flow, { from, evmChain, symbol, present: (title, detail) => Alert.alert(title, detail) });';
const BROADCAST_CALL = '    const outcome = await broadcastRegular(\n';
await signerMutant("the regular broadcast handed the wallet's signer, which it calls before the send", {
  [SCREEN_FILE]: [[WALLET_LINE, '  const { accounts, activeAccount, signWith } = useWallet();'],
    [BINDER_LINE, '    bindColdSignActions(flow, { from, evmChain, symbol, present: (title, detail) => Alert.alert(title, detail), signWith });']],
  [HOOK_FILE]: [['  present: (title: string, detail: string) => void;\n}', '  present: (title: string, detail: string) => void;\n  signWith?: (chainId: string, expect: string, use: (signer: unknown) => Promise<unknown>) => Promise<unknown>;\n}'],
    [BROADCAST_CALL, '    await ctx.signWith?.(EVM_CHAIN_ID, from, async () => undefined);\n    const outcome = await broadcastRegular(\n']],
});
await signerMutant('the regular Show asking for the device prompt before the request is built', {
  [HOOK_FILE]: [["import { t, tx } from '../../i18n/index';", "import { t, tx } from '../../i18n/index';\nimport { requireLocalAuth } from '../../wallet/biometric';"],
    ['    const outcome = await showRegular(\n', "    await requireLocalAuth('Show the request');\n    const outcome = await showRegular(\n"]],
});
await signerMutant('the smart-account submission awaiting the stage after a device approval', {
  [HOOK_FILE]: [["import { t, tx } from '../../i18n/index';", "import { t, tx } from '../../i18n/index';\nimport { afterDeviceApproval } from '../../wallet/pre-prompt-guard';"],
    ['    const outcome = await submitSmart(\n', "    await afterDeviceApproval(() => undefined);\n    const outcome = await submitSmart(\n"]],
});
await signerMutant('the hook reading the key vault', {
  [HOOK_FILE]: [["import { t, tx } from '../../i18n/index';", "import { t, tx } from '../../i18n/index';\nimport { readPhrase } from '../../wallet/storage';\nvoid readPhrase;"]],
});

{
  // Every message the flow presents goes through the one presenter the screen hands over: the screen's presenter is
  // marked, every scenario is run, and every alert must carry the mark. The screen's one Alert.alert is that presenter.
  const MARKED = '    bindColdSignActions(flow, { from, evmChain, symbol, present: (title, detail) => Alert.alert(`‹presented› ${title}`, detail) });';
  const presenterProblems = async (overlay) => {
    const out = [];
    for (const [name, t] of Object.entries(await tracesOf(overlay))) {
      if (t.some((e) => e[0] === 'error')) out.push(`${name}: did not run`);
      for (const e of t) if (e[0] === 'call' && e[1] === 'Alert.alert' && !String(e[2][0]).startsWith('‹presented› ')) out.push(`${name}: ${json(e[2]).slice(0, 120)}`);
    }
    return out;
  };
  const marked = applyPairs(SCREEN_FILE, readApp(SCREEN_FILE), [[BINDER_LINE, MARKED]]);
  const alerts = Object.values(RECORD).flat().filter((e) => e[0] === 'call' && e[1] === 'Alert.alert').length;
  const problems = marked.text === null ? [marked.why] : await presenterProblems({ [SCREEN_FILE]: marked.text });
  check(`every message the flow presents goes through the one presenter the screen hands over (${alerts} alerts in the record, every one through it)`,
    alerts >= 8 && problems.length === 0, problems.slice(0, 3).join('; '));
  const screenAlerts = (readApp(SCREEN_FILE).match(/Alert\.alert\(/g) ?? []).length;
  check('the screen calls Alert.alert in one place, the presenter, and the hook and the flow not at all',
    screenAlerts === 1 && !/\bAlert\b/.test(readApp(HOOK_FILE)) && !/\bAlert\b/.test(readApp(FLOW_FILE)), `screen ${screenAlerts}`);
  const bypass = applyPairs(HOOK_FILE, readApp(HOOK_FILE), [
    ["import { useEffect, useRef, useState } from 'react';", "import { useEffect, useRef, useState } from 'react';\nimport { Alert } from 'react-native';"],
    ['        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);\n        setPhase(AFTER.broadcast', '        Alert.alert(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);\n        setPhase(AFTER.broadcast'],
  ]);
  const found = bypass.text === null ? [bypass.why] : await presenterProblems({ [SCREEN_FILE]: marked.text, [HOOK_FILE]: bypass.text });
  check('MUTANT (the hook presenting a message itself, past the presenter) is caught', bypass.text !== null && found.length > 0 && !found.some((f) => f.endsWith('did not run')), found[0] ?? 'every alert went through the presenter');
}

// (a) Every guard that decides whether a late answer is applied to what is shown now.
const unguard = (guarded) => [guarded, guarded.replace(/if \(!?cancelled\) |if \(!mounted\.current\) return;\n\s*/, '')];
for (const [what, anchor, names] of [
  ['a token list applied after the network changed', '        if (!cancelled) setTokens(list);', ['regular: a token list that arrives after the network changed is not shown']],
  ['a token list that failed applied after the network changed', '        if (!cancelled) setTokens([]);', ['regular: a token list that fails after the network changed is not applied']],
  ["the smart-account settings applied after the network changed", '        if (!cancelled) setAaConfig(c);', ['smart: a settings read that arrives after the network changed is not used']],
  ["smart-account settings that failed applied after the network changed", '        if (!cancelled) setAaConfig(null);', ['smart: a settings read that fails after the network changed is not applied']],
  ["the smart account's reading applied after the network changed", '      if (!cancelled) setAaAccountState({ key: aaAccountKey, ...read });',
    ['smart: an account read that arrives after the network changed is not shown', 'smart: an account read that fails after the network changed is not shown']],
  ['the review quoted after the screen closed', "      case 'quoted':\n        if (!mounted.current) return;\n        setQuote(outcome.quote);", ['closed: while the review is quoting']],
  ['a failed review applied after the screen closed', "      case 'failed':\n        if (!mounted.current) return;\n        fail(outcome.error, sendSymbol);", ['closed: while the review is quoting, then it fails']],
  ['Max applied after the screen closed', "    if (!mounted.current) return;\n    if (outcome.kind === 'max') {\n      if (!token) lastMax.current", ['closed: while Max reads', 'closed: while Max reads, then it fails']],
  ['the broadcast applied after the screen closed', '        if (!mounted.current) return;\n        setResult(outcome.sent);', ['closed: while the broadcast is sending']],
  ['a failed broadcast applied after the screen closed', '        if (!mounted.current) return;\n        setError(describeColdError(outcome.error, sendSymbol, symbol,', ['closed: while the broadcast is sending, then it fails']],
  ["the smart account's review applied after the screen closed", "        if (!mounted.current) return;\n        aaBundle.current = outcome.bundle;", ['closed: while the smart review is quoting']],
  ["a failed smart-account review applied after the screen closed", "        if (!mounted.current) return;\n        const d = describeColdAaError(outcome.error, 'quote',", ['closed: while the smart review is quoting, then it fails']],
  ["the smart account's Max applied after the screen closed", "    if (!mounted.current) return;\n    if (outcome.kind === 'max') {\n      if (!token) lastAaMax.current", ['closed: while the smart Max reads', 'closed: while the smart Max reads, then it fails']],
  ["the smart account's request applied after the screen closed", '        if (!mounted.current) return;\n        setAaRequest(outcome.request);', ['closed: while the smart request is prepared']],
  ["a smart-account request that failed applied after the screen closed", "        if (!mounted.current) return;\n        const d = describeColdAaError(outcome.error, 'prepare',", ['closed: while the smart request is prepared, then it fails']],
  ['the submission applied after the screen closed', '        if (!mounted.current) return;\n        const { userOpHash } = outcome;', ['closed: while the submission is sending']],
  ['a failed submission applied after the screen closed', "        if (!mounted.current) return;\n        const d = describeColdAaError(outcome.error, 'submit',", ['closed: while the submission is sending, then it fails']],
]) {
  await screenMutant(`the guard dropped: ${what}`, { [HOOK_FILE]: [unguard(anchor)] }, names);
}
await screenMutant("the guard dropped: a replacement's quote applied after the network changed or the screen closed", { [HOOK_FILE]: [["    ).then((outcome) => {\n      if (cancelled) return;\n", '    ).then((outcome) => {\n']] },
  ['replace: the network changed while quoting', 'replace: the network changed while quoting, then the first quote fails', 'closed: while the replacement is quoted', 'closed: while the replacement is quoted, then it fails']);
await screenMutant("the screen never marked closed (every late answer applied)", { [HOOK_FILE]: [['    return () => {\n      mounted.current = false;\n    };\n', '    return () => undefined;\n']] },
  ['closed: while the review is quoting', 'closed: while the submission is sending']);
await screenMutant("the smart account's reading for another network or account shown (the key not compared)", { [HOOK_FILE]: [['const aaAccountView = aaAccountState && aaAccountState.key === aaAccountKey ? aaAccountState : null;', 'const aaAccountView = aaAccountState;']] },
  ['smart: the account read shown, then the network changed while the new reads are held']);
{
  // Not reachable from the screen: a receipt arrives only for the one operation the success view shows (a second
  // submission needs Done, which leaves the screen), so the guard that applies a receipt only to its own operation
  // changes nothing the record can see. Section 3 holds it by behaviour ("the receipt: ..."); this line shows that
  // the record cannot, so that nobody counts it as caught here.
  const { overlay } = overlayOf({ [FLOW_FILE]: [['  if (!(prev && prev.userOpHash === userOpHash)) return prev;\n', '  if (!prev) return prev;\n']] });
  const diffs = overlay === null ? ['mutant not built'] : await differing(overlay, Object.keys(RECORD).filter((n) => /receipt/.test(n)));
  check("UNREACHABLE FROM THE SCREEN (the receipt applied to another operation's result): no scenario with a receipt differs; section 3 holds the guard",
    diffs.length === 0, diffs[0] ?? '');
}

// (b) Every branch of the function that words an error, each error name it tells apart.
const DESCRIBE_TEST = "  if (e instanceof ReplacementRefusedError || (e as { name?: unknown } | null)?.name === 'ReplacementRefusedError') {";
await screenMutant('a replacement refusal worded as any other failure (both tests dropped)', { [HOOK_FILE]: [[DESCRIBE_TEST, '  if (false) {']] },
  ['replace: no longer pending when opened', 'replace: no longer pending at the broadcast']);
await screenMutant("a refusal known only by its name worded as any other failure (the name's test dropped)", { [HOOK_FILE]: [[DESCRIBE_TEST, '  if (e instanceof ReplacementRefusedError) {']] },
  ['replace: refused before the broadcast', 'replace: the quote is refused']);
{
  // The instanceof test is equivalent to the name's test: send.ts's ReplacementRefusedError sets its name, so every
  // refusal the instanceof test meets passes the name's test too. The mutant that drops it changes nothing, and that
  // is why: a check, not a catch.
  const SEND = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/send.ts')).href);
  const { overlay } = overlayOf({ [HOOK_FILE]: [[DESCRIBE_TEST, "  if ((e as { name?: unknown } | null)?.name === 'ReplacementRefusedError') {"]] });
  const diffs = overlay === null ? ['mutant not built'] : await differing(overlay, Object.keys(RECORD).filter((n) => /^replace: /.test(n)));
  check("EQUIVALENT MUTANT (the instanceof test dropped from the error wording): no replacement scenario differs, because send.ts's ReplacementRefusedError carries the name 'ReplacementRefusedError'",
    diffs.length === 0 && new SEND.ReplacementRefusedError('x').name === 'ReplacementRefusedError', diffs[0] ?? '');
}
await screenMutant("a replacement refusal titled as a send failure", { [HOOK_FILE]: [["    return { title: tx('Not replaced'), detail: (e as Error).message };", "    return { title: tx('Not sent'), detail: (e as Error).message };"]] },
  ['replace: no longer pending when opened']);
await screenMutant('the rehearsal note never asked for on a refused broadcast', { [HOOK_FILE]: [['{ minimumFeeRehearsal: minimumFeeRehearsalOf(quote) !== null }', '{ minimumFeeRehearsal: false }']] },
  ['regular: the minimum-fee rehearsal, refused as underpriced']);
await screenMutant('the rehearsal note asked for on every refused broadcast', { [HOOK_FILE]: [['{ minimumFeeRehearsal: minimumFeeRehearsalOf(quote) !== null }', '{ minimumFeeRehearsal: true }']] },
  ['regular: the broadcast fails, then again']);
await screenMutant('the recipient and the amount refusals worded as one another', { [HOOK_FILE]: [["    if (refusal.kind === 'invalid-recipient') setError(", "    if (refusal.kind !== 'invalid-recipient') setError("]] },
  ['form: no recipient', 'form: an amount of zero']);
await screenMutant("the amount's own sentence replaced by the generic one", { [HOOK_FILE]: [["detail: refusal.error instanceof Error ? refusal.error.message : tx('Invalid amount.')", "detail: tx('Invalid amount.')"]] },
  ['form: an amount that does not parse']);
await screenMutant("a smart-account review's failure worded as a preparation's", { [HOOK_FILE]: [["        const d = describeColdAaError(outcome.error, 'quote', { deployed: null, bundlerUrl: aaConfig?.bundlerUrl ?? null });\n        setError({ title: d.title, detail: d.detail });\n        setPhase(", "        const d = describeColdAaError(outcome.error, 'prepare', { deployed: null, bundlerUrl: aaConfig?.bundlerUrl ?? null });\n        setError({ title: d.title, detail: d.detail });\n        setPhase("]] },
  ['smart: the quote fails']);
await screenMutant("a smart-account preparation's failure worded as a submission's", { [HOOK_FILE]: [["describeColdAaError(outcome.error, 'prepare', aaContext());", "describeColdAaError(outcome.error, 'submit', aaContext());"]] },
  ['smart: the request cannot be prepared']);
await screenMutant("a smart-account submission's failure worded as a preparation's", { [HOOK_FILE]: [["describeColdAaError(outcome.error, 'submit', aaContext());", "describeColdAaError(outcome.error, 'prepare', aaContext());"]] },
  ['smart: the submission fails']);
await screenMutant('a submission refusal that keeps the request sent back to the form', { [HOOK_FILE]: [['        if (d.back) aaBackToForm();', '        if (!d.back) aaBackToForm();']] },
  ['smart: the submission is refused, the request kept', 'smart: the submission is refused, back to the form']);
await screenMutant("the smart-account context of an error without the quote's deployment", { [HOOK_FILE]: [['    deployed: aaQuote?.deployed ?? null,', '    deployed: null,']] },
  ['smart: the request cannot be prepared', 'smart: the submission fails']);
await screenMutant("the spending check's failure shown without its sentence", { [HOOK_FILE]: [["{ error: outcome.error instanceof Error ? outcome.error.message : String(outcome.error) }", "{ error: '' }"]] },
  ['replace: the spending check cannot be made']);
await screenMutant("a request that cannot be prepared shown without its sentence", { [HOOK_FILE]: [["setError({ title: tx('The request could not be prepared'), detail: outcome.error instanceof Error ? outcome.error.message : String(outcome.error) });", "setError({ title: tx('The request could not be prepared'), detail: '' });"]] },
  ['regular: the request cannot be prepared']);
await screenMutant("the smart account's reading shown without its error", { [FLOW_FILE]: [['    return { account: null, error: e instanceof Error ? e.message : String(e) };', '    return { account: null, error: null };']] },
  ['smart: the account cannot be read']);
await screenMutant("a scanned signature's refusal not shown", { [HOOK_FILE]: [['      setVerified(null);\n      setSignatureError(e instanceof Error ? e.message : String(e));', '      setVerified(null);\n      setSignatureError(null);']] },
  ['regular: every refused scan, then a good one']);
await screenMutant("a scanned smart-account signature's refusal not shown", { [HOOK_FILE]: [['      setAaSignature(null);\n      setSignatureError(e instanceof Error ? e.message : String(e));', '      setAaSignature(null);\n      setSignatureError(null);']] },
  ['smart: every refused scan, then a good one']);

// (c) Every value the screen hands to the hook and to the steps, each handed another value of its type.
const HOOK_INPUT = '  const flow = useColdSignFlow({\n    from,\n    refusal,\n    evmChain,\n    symbol,\n    replacing: replace,\n    initialTokenId: route.params?.tokenId ?? null,\n    requestPrefill,\n  });';
const handed = (from, to) => ({ [SCREEN_FILE]: [[HOOK_INPUT, HOOK_INPUT.replace(from, to)]] });
await screenMutant('the hook handed another watched address', handed('    from,\n', '    from: from === null ? null : from.toLowerCase(),\n'),
  ['smart: switched on, the account read, review, show, scan, submit, the receipt found, Done', 'replace: speed up, show, scan, broadcast']);
await screenMutant("the hook handed no refusal for an account it must refuse", handed('    refusal,\n', '    refusal: null,\n'), ['replace: an account with a key is refused and nothing is quoted']);
await screenMutant('the hook handed another network', handed('    evmChain,\n', '    evmChain: { ...evmChain, caip2: EVM_CHAIN_ID },\n'), ['form: mounted on Ethereum Sepolia']);
await screenMutant("the hook handed another network's decimal id", handed('    evmChain,\n', "    evmChain: { ...evmChain, chainIdDecimal: '1' },\n"), ['smart: switched on and off']);
await screenMutant("the hook handed the network's label as its coin", handed('    symbol,\n', '    symbol: evmChain.label,\n'), ['replace: the quote fails']);
await screenMutant('the hook handed no replacement', handed('    replacing: replace,\n', '    replacing: null,\n'), ['replace: speed up, show, scan, broadcast']);
await screenMutant('the hook handed the other replacement action', handed('    replacing: replace,\n', "    replacing: replace === null ? null : { ...replace, action: replace.action === 'cancel' ? 'speed-up' : 'cancel' },\n"), ['replace: speed up, show, scan, broadcast']);
await screenMutant('the hook handed no token chosen by the route', handed('    initialTokenId: route.params?.tokenId ?? null,\n', '    initialTokenId: null,\n'), ['form: the token chosen by the route']);
await screenMutant("the hook handed no payment link's values", handed('    requestPrefill,\n', '    requestPrefill: null,\n'), ['form: a payment link fills the form']);
await screenMutant('the title set after the flow\'s reads (the title effect moved below the hook)', { [SCREEN_FILE]: [["  useEffect(() => {\n    navigation.setOptions({ title: t('home.link.coldSign') });\n  }, [navigation]);\n", ''], ['    requestPrefill,\n  });\n', "    requestPrefill,\n  });\n  useEffect(() => {\n    navigation.setOptions({ title: t('home.link.coldSign') });\n  }, [navigation]);\n"]] },
  ['form: mounted on Ethereum Sepolia']);
const binder = (to) => ({ [SCREEN_FILE]: [[BINDER_LINE, to]] });
await screenMutant('the steps handed another watched address', binder('    bindColdSignActions(flow, { from: from.toLowerCase(), evmChain, symbol, present: (title, detail) => Alert.alert(title, detail) });'),
  ['regular: review, show, scan, broadcast, the explorer and Done']);
await screenMutant('the steps handed another network', binder('    bindColdSignActions(flow, { from, evmChain: { ...evmChain, caip2: EVM_CHAIN_ID }, symbol, present: (title, detail) => Alert.alert(title, detail) });'),
  ['regular: review, show, scan, broadcast, the explorer and Done']);
await screenMutant("the steps handed another network's decimal id", binder("    bindColdSignActions(flow, { from, evmChain: { ...evmChain, chainIdDecimal: '1' }, symbol, present: (title, detail) => Alert.alert(title, detail) });"),
  ['smart: switched on, the account read, review, show, scan, submit, the receipt found, Done']);
await screenMutant('the steps handed no block explorer', binder("    bindColdSignActions(flow, { from, evmChain: { ...evmChain, explorerTxBase: '' }, symbol, present: (title, detail) => Alert.alert(title, detail) });"),
  ['regular: review, show, scan, broadcast, the explorer and Done']);
await screenMutant("the steps handed the network's label as its coin", binder('    bindColdSignActions(flow, { from, evmChain, symbol: evmChain.label, present: (title, detail) => Alert.alert(title, detail) });'),
  ['regular: review, show, scan, broadcast, the explorer and Done']);
await screenMutant('the steps handed a presenter that shows nothing', binder('    bindColdSignActions(flow, { from, evmChain, symbol, present: () => undefined });'),
  ['regular: the endpoint moved before the broadcast']);
await screenMutant('the steps handed a presenter with the title and the detail swapped', binder('    bindColdSignActions(flow, { from, evmChain, symbol, present: (title, detail) => Alert.alert(detail, title) });'),
  ['smart: the endpoint moved before Show']);

// The two paths handed in place of one another.
await screenMutant("Review taking the smart account's path for the regular account and the other way round", { [SCREEN_FILE]: [['onPress={() => void (aaActive ? onAaReview() : onReview())}', 'onPress={() => void (aaActive ? onReview() : onAaReview())}']] },
  ['regular: review, show, scan, broadcast, the explorer and Done', 'smart: switched on, the account read, review, show, scan, submit, the receipt found, Done']);
await screenMutant("Max taking the smart account's path for the regular account and the other way round", { [HOOK_FILE]: [['    if (aaActive) return onAaMax();', '    if (!aaActive) return onAaMax();']] },
  ['form: Max of the coin', 'smart: Max of the coin, then the review sends the Max figure']);
await screenMutant('a replacement taken for a new send', { [FLOW_FILE]: [["  return q !== null && q.kind === 'evm' && 'replacement' in q;", "  return q !== null && q.kind === 'evm' && 'replacement' in q && false;"]] },
  ['replace: speed up, show, scan, broadcast']);
await screenMutant('a new send taken for a replacement', { [FLOW_FILE]: [["  return q !== null && q.kind === 'evm' && 'replacement' in q;", "  return q !== null && q.kind === 'evm';"]] },
  ['regular: review, show, scan, broadcast, the explorer and Done']);
{
  // Not reachable from the screen: a replacement never shows the form's fields or the smart-account switch (its
  // review's Back leaves the screen, and a failed quote shows only the error and Back), so the smart account cannot
  // be switched on for a replacement whether or not it is offered. This line shows that the record cannot see the
  // test, so that nobody counts it as caught.
  const { overlay } = overlayOf({ [HOOK_FILE]: [['const aaOffered = aaConfig !== null && from !== null && aaRefusal === null && !replacing;', 'const aaOffered = aaConfig !== null && from !== null && aaRefusal === null;']] });
  const diffs = overlay === null ? ['mutant not built'] : await differing(overlay, Object.keys(RECORD).filter((n) => /^replace: /.test(n)));
  check('UNREACHABLE FROM THE SCREEN (the smart account offered for a replacement): no replacement scenario differs, since a replacement never draws the switch',
    diffs.length === 0, diffs[0] ?? '');
}

// The account and the network of the review handed where those of the moment are.
await screenMutant("the broadcast sent from the request's address instead of the watched address of the moment", { [HOOK_FILE]: [['      { quote, quotedUrl, from, caip2: evmChain.caip2, explorerTxBase: evmChain.explorerTxBase, signature: verified.signature },', '      { quote, quotedUrl, from: request.from, caip2: evmChain.caip2, explorerTxBase: evmChain.explorerTxBase, signature: verified.signature },']] },
  ['regular: the account changed between the scan and the broadcast']);
await screenMutant("the request built for the reviewed quote's recipient instead of the watched address of the moment", { [HOOK_FILE]: [['      { quote, quotedUrl, from, caip2: evmChain.caip2, nativeSymbol: symbol },', '      { quote, quotedUrl, from: quote.to ?? from, caip2: evmChain.caip2, nativeSymbol: symbol },']] },
  ['regular: review, show, scan, broadcast, the explorer and Done']);
await screenMutant("the smart account's request prepared for the reviewed quote's owner instead of the watched address of the moment", { [HOOK_FILE]: [['      { bundle, quote: aaQuote, quotedUrl, owner: from, caip2: evmChain.caip2, nativeSymbol: symbol },', '      { bundle, quote: aaQuote, quotedUrl, owner: aaQuote.owner, caip2: evmChain.caip2, nativeSymbol: symbol },']] },
  ['smart: the account changed between the review and Show']);
await screenMutant("the smart account's submission counted for the request's owner instead of the watched address of the moment", { [HOOK_FILE]: [['      { bundle, request: aaRequest, quote: aaQuote, signatureText: aaSignature, quotedUrl, owner: from, caip2: evmChain.caip2 },', '      { bundle, request: aaRequest, quote: aaQuote, signatureText: aaSignature, quotedUrl, owner: aaRequest.owner, caip2: evmChain.caip2 },']] },
  ['smart: the account changed between the scan and Submit']);
await screenMutant("the smart account's submission counted on the request's network instead of the network of the moment", { [HOOK_FILE]: [['      { bundle, request: aaRequest, quote: aaQuote, signatureText: aaSignature, quotedUrl, owner: from, caip2: evmChain.caip2 },', '      { bundle, request: aaRequest, quote: aaQuote, signatureText: aaSignature, quotedUrl, owner: from, caip2: `eip155:${aaRequest.chainId}` },']] },
  ['smart: the network changed between the scan and Submit']);
await screenMutant("the smart account's spending limits asked on the quote's network instead of the network of the moment", { [HOOK_FILE]: [['      { bundle, quote: aaQuote, quotedUrl, owner: from, caip2: evmChain.caip2, nativeSymbol: symbol },', '      { bundle, quote: aaQuote, quotedUrl, owner: from, caip2: `eip155:${aaQuote.chainId}`, nativeSymbol: symbol },']] },
  ['smart: the network changed between the review and Show']);
await screenMutant("the regular spending limits asked on the quote's network instead of the network of the moment", { [HOOK_FILE]: [['      { quote, quotedUrl, from, caip2: evmChain.caip2, nativeSymbol: symbol },', '      { quote, quotedUrl, from, caip2: `eip155:${quote.chainId}`, nativeSymbol: symbol },']] },
  ['regular: the network changed between the review and the request']);

// The order of the gates, each moved, caught by the record as well as by section 3.
await screenMutant("the smart account's spending limits asked before the endpoint is compared", { [FLOW_FILE]: [
  ["  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n  const allowed = await spendingGateForQuote({ chain: caip2, owner, from: owner, quote, url: quotedUrl });\n  if (!allowed) return { kind: 'over-limit' };\n",
    "  const allowed = await spendingGateForQuote({ chain: caip2, owner, from: owner, quote, url: quotedUrl });\n  if (!allowed) return { kind: 'over-limit' };\n  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n"]] },
['smart: the endpoint moved before Show']);
await screenMutant('the endpoint compared before the expiry at Submit', { [FLOW_FILE]: [
  ["  if (coldAaRequestExpired(request, nowSeconds())) return { kind: 'expired' };\n  if (!quotedUrl) return { kind: 'nothing' };\n  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n",
    "  if (!quotedUrl) return { kind: 'nothing' };\n  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n  if (coldAaRequestExpired(request, nowSeconds())) return { kind: 'expired' };\n"]] },
['smart: the request has expired at Submit, its timer not yet run']);
await screenMutant('the broadcast shown as sending before the endpoint is compared', { [FLOW_FILE]: [
  ["  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n  progress();\n  try {\n    let sent: SendResult;",
    "  progress();\n  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n  try {\n    let sent: SendResult;"]] },
['regular: the endpoint moved before the broadcast']);
await screenMutant('the amount read before the recipient is checked', { [FLOW_FILE]: [
  ["  const validation = validateRecipient(keyChain, input.recipient);\n  if (!validation.ok) return { kind: 'invalid-recipient', detail: validation.error };\n  let amount: bigint;\n  try {\n    amount = parseUnits(input.amountText, input.decimals);\n    if (amount <= 0n) throw new Error('Enter an amount greater than zero.');\n  } catch (error) {\n    return { kind: 'invalid-amount', error };\n  }\n",
    "  let amount: bigint;\n  try {\n    amount = parseUnits(input.amountText, input.decimals);\n    if (amount <= 0n) throw new Error('Enter an amount greater than zero.');\n  } catch (error) {\n    return { kind: 'invalid-amount', error };\n  }\n  const validation = validateRecipient(keyChain, input.recipient);\n  if (!validation.ok) return { kind: 'invalid-recipient', detail: validation.error };\n"]] },
['form: no recipient']);
await screenMutant('the regular request built whatever the spending limits say', { [FLOW_FILE]: [["  if (!allowed) return { kind: 'over-limit' };\n  try {\n    const tx = coldSignTxFromQuote(quote);", '  try {\n    const tx = coldSignTxFromQuote(quote);']] },
  ['regular: the spending limit refuses']);
await screenMutant('Show for the off-line signer pressable while the simulation failed and the consent is off', { [SCREEN_FILE]: [['disabled={simulationFailed && !overrideSimulation}', 'disabled={false}']] },
  ['regular: the simulation fails, the consent switch, then Show']);

// ---------------------------------------------------------------------------
// 3. Each step of cold-sign-flow.ts with recording fakes
// ---------------------------------------------------------------------------

console.log('\ncheck-cold-sign-flow: 3. each step of cold-sign-flow.ts with recording fakes; mutants of cold-sign-flow.ts');

// Distinct values for every argument a step could pass in place of another. The networks: the active one, a token's
// network, the network a replacement was reviewed on, and the id the wallet's EVM key and endpoint are kept under.
// The accounts: the watched address of the moment, the address that sent the transaction a replacement replaces, the
// recipient as typed and as checked, a quote's recipient, USDC. The endpoints: the one a quote was prepared through,
// the wallet's of now, the one a failover moves to.
const KEY_CHAIN = 'eip155:1';
const CAIP2 = 'eip155:11155111';
const TOKEN_CHAIN = 'eip155:84532';
const REVIEWED_CHAIN = 'eip155:421614';
const OWNER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const REPLACED_FROM = '0xdd2fd4581271e230360230f9337d5c0430bf44c0';
const TYPED = '  typed recipient  ';
const NORMALIZED = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
const QUOTE_TO = '0x2546BcD3c84621e976D8185a91A922aE77ECEc30';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const QUOTED_URL = 'https://quoted.example/rpc';
const NODE_URL = 'https://node.example/rpc';
const FAILOVER_URL = 'https://failover.example/rpc';
const EXPLORER = 'https://explorer.example/tx/';
const PENDING_HASH = `0x${'5c'.repeat(32)}`;
const OP_HASH = `0x${'0e'.repeat(32)}`;
const BUNDLE_TX = `0x${'7a'.repeat(32)}`;
const AMOUNT = 1_234n;
const DECIMALS = 7;
const NOW_S = 1_795_000_000;
const TOKEN = Object.freeze({ assetId: Object.freeze({ chainId: TOKEN_CHAIN, reference: USDC }), symbol: 'USDC', decimals: 6 });
const EVM_QUOTE = Object.freeze({ tag: 'evmQuote', kind: 'evm', to: QUOTE_TO, fee: 21n });
const ERC20_QUOTE = Object.freeze({ tag: 'erc20Quote', kind: 'erc20', to: QUOTE_TO, fee: 34n, symbol: 'USDC', decimals: 6 });
const REPLACEMENT_QUOTE = Object.freeze({ tag: 'replacementQuote', kind: 'evm', to: QUOTE_TO, fee: 55n,
  replacement: Object.freeze({ from: REPLACED_FROM, chain: REVIEWED_CHAIN, recordedAction: 'cancel', replaces: PENDING_HASH }) });
const AA_QUOTE = Object.freeze({ tag: 'aaQuote', owner: REPLACED_FROM, chainId: 421614n });
const START_EP = Object.freeze({ url: NODE_URL, network: Object.freeze({ chainId: CAIP2 }) });
const FAILOVER_EP = Object.freeze({ url: FAILOVER_URL, network: Object.freeze({ chainId: CAIP2 }) });
const RESERVED = Object.freeze({ tag: 'reserved' });
const AA_RESERVED = Object.freeze({ tag: 'aaReserved' });
const LAST = Object.freeze({ text: '0.5', from: OWNER, chainId: KEY_CHAIN, reserved: RESERVED });
const SMART_LAST = Object.freeze({ text: '0.5', owner: OWNER, chain: CAIP2, reserved: AA_RESERVED });
const RECORDS = Object.freeze({ tag: 'records' });
const GROUPS = Object.freeze([Object.freeze({ tag: 'group' })]);
const GROUP = GROUPS[0];
const SPEND = Object.freeze({ spender: REPLACED_FROM, calls: Object.freeze([]), fee: 55n });
const AA_SPEND = Object.freeze({ spender: OWNER, calls: Object.freeze([Object.freeze({ to: QUOTE_TO, value: 9n })]), fee: 77n });
const CHECK = Object.freeze({ tag: 'spendingCheck' });
const TX = Object.freeze({ tag: 'tx' });
const COLD_REQUEST = Object.freeze({ tag: 'coldRequest', from: OWNER });
const BROADCAST_QUOTE = Object.freeze({ tag: 'broadcastQuote' });
const SIGNATURE = Object.freeze({ tag: 'signature' });
const SENT = Object.freeze({ txid: `0x${'ab'.repeat(32)}`, explorerUrl: null });
const BUNDLE = Object.freeze({ tag: 'bundle' });
const CONFIG = Object.freeze({ tag: 'aaConfig' });
const ACCOUNT = Object.freeze({ tag: 'aaAccount' });
const AA_REQUEST = Object.freeze({ tag: 'aaRequest', owner: OWNER });
const SIGNER_NAMES = ['signWith', 'requireLocalAuth', 'afterDeviceApproval'];

/**
 * A recording run of one step: every effect records [name, ...arguments] in
 * `log` and answers from `answers` (a value, an Error to throw, or a function
 * of the arguments); progress records ['progress']. withEndpoint hands its
 * function the endpoint `answers.failoverTo` names (else the endpoint of now)
 * and returns that endpoint with the value; the request id is made from the
 * random bytes it is handed.
 */
function fakes(answers = {}) {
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
    getEndpoint: fx('getEndpoint', START_EP),
    quoteEndpointChange: syncFx('quoteEndpointChange', null),
    withEndpoint: async (chainId, op) => {
      log.push(['withEndpoint', chainId]);
      const ep = answers.failoverTo ?? START_EP;
      return { value: await op(ep), endpoint: ep, switched: ep !== START_EP };
    },
    validateRecipient: syncFx('validateRecipient', { ok: true, normalized: NORMALIZED }),
    parseUnits: syncFx('parseUnits', AMOUNT),
    formatUnits: syncFx('formatUnits', (v, d, m) => `${v} at ${d}/${m}`),
    prepareErc20Send: fx('prepareErc20Send', ERC20_QUOTE),
    prepareEvmSend: fx('prepareEvmSend', EVM_QUOTE),
    amountIsLastMax: syncFx('amountIsLastMax', (last) => last !== null),
    minimumFeeRehearsalArmed: syncFx('minimumFeeRehearsalArmed', false),
    maxErc20Send: fx('maxErc20Send', 400n),
    maxEvmSendDetails: fx('maxEvmSendDetails', { amount: 900n, reserved: RESERVED }),
    loadPendingRegistry: fx('loadPendingRegistry', { records: RECORDS }),
    nonceGroups: syncFx('nonceGroups', GROUPS),
    groupForHash: syncFx('groupForHash', GROUP),
    prepareEvmReplacement: fx('prepareEvmReplacement', REPLACEMENT_QUOTE),
    refused: (message) => Object.assign(new Error(message), { name: 'ReplacementRefusedError' }),
    replacementSpendingInput: syncFx('replacementSpendingInput', SPEND),
    evaluateBeforeSigning: fx('evaluateBeforeSigning', CHECK),
    confirmSpendingCheck: fx('confirmSpendingCheck', true),
    spendingGateForQuote: fx('spendingGateForQuote', true),
    coldSignTxFromQuote: syncFx('coldSignTxFromQuote', TX),
    coldSignSummary: syncFx('coldSignSummary', 'the summary'),
    buildColdSignRequest: syncFx('buildColdSignRequest', COLD_REQUEST),
    newColdSignRequestId: (random) => {
      log.push(['newColdSignRequestId']);
      return `id ${Buffer.from(random(4)).toString('hex')}`;
    },
    randomBytes: syncFx('randomBytes', (n) => new Uint8Array(n).fill(0xab)),
    endpointChange: fx('endpointChange', null),
    checkReplacementBeforeApproval: fx('checkReplacementBeforeApproval', undefined),
    sendEvmReplacementWithSignature: fx('sendEvmReplacementWithSignature', SENT),
    recordAcceptedSpend: fx('recordAcceptedSpend', undefined),
    sendEvmWithSignature: fx('sendEvmWithSignature', SENT),
    coldSignBroadcastQuote: syncFx('coldSignBroadcastQuote', BROADCAST_QUOTE),
    consumeMinimumFeeRehearsal: syncFx('consumeMinimumFeeRehearsal', false),
    createColdOwnerAaClient: syncFx('createColdOwnerAaClient', BUNDLE),
    readColdAaAccount: fx('readColdAaAccount', ACCOUNT),
    bundleFor: syncFx('bundleFor', BUNDLE),
    quoteColdAa: fx('quoteColdAa', AA_QUOTE),
    maxAaErc20Send: fx('maxAaErc20Send', 300n),
    maxAaSendDetails: fx('maxAaSendDetails', { amount: 800n, reserved: AA_RESERVED }),
    prepareColdAaRequest: fx('prepareColdAaRequest', AA_REQUEST),
    nowSeconds: () => {
      log.push(['nowSeconds']);
      return NOW_S;
    },
    coldAaRequestExpired: syncFx('coldAaRequestExpired', false),
    submitColdAa: fx('submitColdAa', { userOpHash: OP_HASH }),
    spendingInputForQuote: syncFx('spendingInputForQuote', AA_SPEND),
    waitForAaReceipt: fx('waitForAaReceipt', { summary: { success: true, txHash: BUNDLE_TX } }),
  };
  const progress = () => log.push(['progress']);
  const names = () => log.map((e) => e[0]);
  const call = (name) => log.find((e) => e[0] === name);
  const calls = (name) => log.filter((e) => e[0] === name);
  return { log, effects, progress, names, call, calls };
}

const flowsTo = (f, list) => json(f.names()) === json(list);
const none = (f, list) => list.every((n) => !f.names().includes(n));
const same = (a, b) => jsonBig(a) === jsonBig(b);
const FORM = Object.freeze({ recipient: TYPED, amountText: '0.5', decimals: DECIMALS, token: null });
const REVIEW_INPUT = Object.freeze({ ...FORM, from: OWNER, caip2: CAIP2, keyChain: KEY_CHAIN, lastMax: () => null });
const SMART_INPUT = Object.freeze({ ...FORM, owner: OWNER, caip2: CAIP2, keyChain: KEY_CHAIN, lastMax: () => null });
const BROADCAST_INPUT = Object.freeze({ quote: EVM_QUOTE, quotedUrl: QUOTED_URL, from: OWNER, caip2: CAIP2, explorerTxBase: EXPLORER, signature: SIGNATURE });
const SHOW_SMART_INPUT = Object.freeze({ bundle: BUNDLE, quote: AA_QUOTE, quotedUrl: QUOTED_URL, owner: OWNER, caip2: CAIP2, nativeSymbol: 'test ETH' });
const SUBMIT_INPUT = Object.freeze({ bundle: BUNDLE, request: AA_REQUEST, quote: AA_QUOTE, signatureText: 'the signature text', quotedUrl: QUOTED_URL, owner: OWNER, caip2: CAIP2 });

const R = {
  endpoint: "the endpoint: the wallet's endpoint of now read under the id of the wallet's key and compared with the one the quote came from; the comparison's sentence returned",
  endpointUnread: 'the endpoint: an endpoint that cannot be read, or none, counts as none',
  replacement: "the replacement's quote: the pending registry read, the watched address's groups on the network of the moment, the group of the hash; the endpoint of now under the key's id; the replacement priced there for the action, on the network of the moment",
  replacementGone: "the replacement's quote: a hash no longer pending is refused with the wallet's refusal (nothing prepared), before the endpoint is read",
  replacementNoEndpoint: "the replacement's quote: no endpoint, nothing priced",
  reviewRecipient: 'review: a recipient that is not valid is refused first, with its sentence: nothing read, quoted or reported',
  reviewAmount: 'review: an amount of zero, or one that does not parse, is refused after the recipient: nothing quoted or reported',
  reviewNative: "review (the coin): the recipient checked under the key's id, the amount read with the asset's decimals, then reported, then the quote through the endpoint (or the failover's) from the watched address to the checked recipient on the network of the moment; the Max figure read when the quote is asked, its reservation passed; the rehearsal asked on the network of the moment",
  reviewPlain: 'review (the coin): a typed amount is not a Max, and no rehearsal is asked for when none is armed',
  reviewToken: "review (a token): the token's quote from the watched address to the checked recipient, of the token's contract, symbol, decimals and network; no coin quote",
  reviewFails: 'review: a quote that fails is reported as failed, after the progress',
  maxNative: "Max (the coin): the recipient checked, the balance less the fee read through the endpoint for the watched address to the checked recipient, written with the asset's decimals, with its reservation",
  maxToken: "Max (a token): the token's balance read of its contract on its network; a zero balance refused with the token's sentence",
  maxNoRecipient: 'Max: with no valid recipient the estimate is made to no recipient; a balance too small refused with its sentence',
  showRegular: "Show (regular): the Send screen's spending gate asked about the quote on the network of the moment for the watched address, through the quote's endpoint; then the request built from the quote's transaction for the watched address, with the summary and a request id from random bytes",
  showToken: "Show (a token): the summary names the token's symbol and decimals",
  showOver: 'Show: over the spending limits, nothing is built',
  showGateThrows: "Show (regular): a spending gate that throws is not caught: the step rejects, nothing built",
  showReplacement: "Show (a replacement): the replacement's fee checked for the address that sent the replaced transaction, under the watched address of the moment on the network of the moment, then confirmed; the Send screen's gate not asked; the summary names the action and the hash replaced",
  showReplacementUnchecked: 'Show (a replacement): a check or a confirm that fails is "could not be checked", nothing built; a declined confirm is over the limit',
  showFails: 'Show: a request that cannot be built is reported as failed',
  broadcast: "broadcast: the endpoint the quote came from compared first, then reported, then the signature sent through that endpoint from the watched address of the moment, with the broadcast quote and the explorer; then the rehearsal consumed",
  broadcastMoved: 'broadcast: a changed endpoint returns its sentence, before anything is reported or sent',
  broadcastReplacement: "broadcast (a replacement): still pending (the watched address's groups on the network of the moment), checked again through the quote's endpoint, then sent from the watched address of the moment; the spend recorded for the replaced sender under the watched address with the transaction id; then the rehearsal consumed",
  broadcastGone: "broadcast (a replacement): no longer pending is refused with the wallet's refusal (nothing sent)",
  broadcastFails: 'broadcast: a send that fails is reported as failed, nothing consumed',
  bundle: "the smart-account bundle: refused before any request without settings or an owner; otherwise made for the owner on the node handed in, with the network's id as a bigint",
  readAccount: "the smart account's reading: through the endpoint under the key's id, the bundle made on that endpoint for the owner on the network's id, the account read for the owner; an error kept as its sentence",
  reviewSmart: "review (smart account): the form checked, reported, then the bundle made on the endpoint (or the failover's) and the operation quoted for the owner to the checked recipient; a Max only while the form holds the figure Max wrote for this owner and network, with its reservation",
  reviewSmartToken: "review (smart account, a token): the token's operation from the owner to the checked recipient, of the token's contract, symbol, decimals, network and amount",
  reviewSmartNotMax: 'review (smart account): a Max figure written for another owner or network is not a Max',
  maxSmart: "Max (smart account): the bundle on the endpoint, the coin's Max for the owner to the checked recipient (the owner when none), written with the asset's decimals, with its reservation; a token's for its contract and network; a zero refused with its sentence",
  showSmart: "Show (smart account): the endpoint the quote came from compared first, then the spending gate on the network of the moment for the owner, through the quote's endpoint, then reported, then the request prepared for the owner with the time of now and the coin's name",
  showSmartRefused: 'Show (smart account): a changed endpoint returns before the spending gate; over the limits nothing is reported or prepared; a gate that throws rejects; a preparation that fails is reported',
  submit: "Submit (smart account): the expiry checked at the time of now, then the endpoint the quote came from, then reported, then the operation submitted with the stored request, its quote, the signature text, the time and the spend counted for the owner on the network of the moment; then the spend recorded with the operation's hash",
  submitExpired: 'Submit: an expired request is refused before anything else; a request with no quoted endpoint does nothing; a changed endpoint returns before anything is reported or submitted',
  submitFails: 'Submit: a submission that fails is reported as failed, nothing recorded',
  wait: "the receipt: waited for through the operation's bundle and hash, two minutes, every three seconds; a failed wait is a time-out",
  receipt: "the receipt: applied only to the result of the same operation; found gives its success and transaction, a time-out its state",
  replaceTest: 'a quote is a replacement only when it is the coin with a replacement',
  table: 'the phase table: back to the form; a replacement quoted to its review, a failure to the form; a review through quoting to the review or the form; Show to the request and Back to the review; a broadcast through sending to the success view, back to the request when it fails, to the form when the endpoint changed; the smart account through its own quoting, preparing and sending views',
  noSigner: "no step is handed a signer, the device prompt or the stage after it, and none calls one: every step runs to its end with fakes that have none",
};

/** The rows of section 3 for a module with cold-sign-flow.ts's exports, as [name, ok, detail]. */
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
  const rejection = (p) => p.then(() => null, (e) => e);
  const allLogs = [];
  const track = (f) => {
    allLogs.push(f);
    return f;
  };

  await run(R.endpoint, async () => {
    const f = track(fakes({ quoteEndpointChange: 'the endpoint moved' }));
    const out = await flow.endpointChange(QUOTED_URL, { ...f.effects, keyChain: KEY_CHAIN });
    row(R.endpoint, out === 'the endpoint moved' && flowsTo(f, ['getEndpoint', 'quoteEndpointChange']) && f.call('getEndpoint')[1] === KEY_CHAIN &&
      same(f.call('quoteEndpointChange').slice(1), [QUOTED_URL, NODE_URL]), jsonBig(f.log));
  });
  await run(R.endpointUnread, async () => {
    const f = track(fakes({ getEndpoint: new Error('storage unavailable') }));
    await flow.endpointChange(QUOTED_URL, { ...f.effects, keyChain: KEY_CHAIN });
    const g = track(fakes({ getEndpoint: undefined }));
    await flow.endpointChange(QUOTED_URL, { ...g.effects, keyChain: KEY_CHAIN });
    row(R.endpointUnread, same(f.call('quoteEndpointChange').slice(1), [QUOTED_URL, null]) && same(g.call('quoteEndpointChange').slice(1), [QUOTED_URL, null]), jsonBig([f.log, g.log]));
  });

  // The replacement's quote.
  const REPLACE = Object.freeze({ target: Object.freeze({ hash: PENDING_HASH, action: 'cancel' }), from: OWNER, caip2: CAIP2, keyChain: KEY_CHAIN });
  await run(R.replacement, async () => {
    const f = track(fakes({}));
    const out = await flow.quoteReplacement(REPLACE, f.effects);
    row(R.replacement, out.kind === 'quoted' && out.quote === REPLACEMENT_QUOTE && out.url === NODE_URL &&
      flowsTo(f, ['loadPendingRegistry', 'nonceGroups', 'groupForHash', 'getEndpoint', 'prepareEvmReplacement']) &&
      same(f.call('nonceGroups').slice(1), [RECORDS, CAIP2, OWNER]) && f.call('groupForHash')[1] === GROUPS && f.call('groupForHash')[2] === PENDING_HASH &&
      f.call('getEndpoint')[1] === KEY_CHAIN && same(f.call('prepareEvmReplacement').slice(1), [NODE_URL, GROUP, 'cancel', CAIP2]), jsonBig([out, f.log]));
  });
  await run(R.replacementGone, async () => {
    const f = track(fakes({ groupForHash: null }));
    const out = await flow.quoteReplacement(REPLACE, f.effects);
    row(R.replacementGone, out.kind === 'failed' && out.error.name === 'ReplacementRefusedError' &&
      out.error.message === 'This transaction is no longer listed as pending on this phone. Nothing was prepared.' && flowsTo(f, ['loadPendingRegistry', 'nonceGroups', 'groupForHash']), jsonBig([out.error?.message, f.log]));
  });
  await run(R.replacementNoEndpoint, async () => {
    const f = track(fakes({ getEndpoint: undefined }));
    const out = await flow.quoteReplacement(REPLACE, f.effects);
    const g = track(fakes({ prepareEvmReplacement: new Error('node down') }));
    const out2 = await flow.quoteReplacement(REPLACE, g.effects);
    row(R.replacementNoEndpoint, out.kind === 'failed' && out.error.message === 'No network endpoint is configured for this network.' && none(f, ['prepareEvmReplacement']) &&
      out2.kind === 'failed' && out2.error.message === 'node down', jsonBig([out.error?.message, out2.error?.message]));
  });

  // Review on the regular path.
  await run(R.reviewRecipient, async () => {
    const f = track(fakes({ validateRecipient: { ok: false, error: 'Not an address.' } }));
    const out = await flow.reviewRegular(REVIEW_INPUT, f.effects, f.progress);
    row(R.reviewRecipient, out.kind === 'invalid-recipient' && out.detail === 'Not an address.' && flowsTo(f, ['validateRecipient']) &&
      same(f.call('validateRecipient').slice(1), [KEY_CHAIN, TYPED]), jsonBig([out, f.log]));
  });
  await run(R.reviewAmount, async () => {
    const f = track(fakes({ parseUnits: 0n }));
    const out = await flow.reviewRegular(REVIEW_INPUT, f.effects, f.progress);
    const g = track(fakes({ parseUnits: new Error('Not a number.') }));
    const out2 = await flow.reviewRegular(REVIEW_INPUT, g.effects, g.progress);
    row(R.reviewAmount, out.kind === 'invalid-amount' && out.error.message === 'Enter an amount greater than zero.' && flowsTo(f, ['validateRecipient', 'parseUnits']) &&
      same(f.call('parseUnits').slice(1), ['0.5', DECIMALS]) && out2.kind === 'invalid-amount' && out2.error.message === 'Not a number.' && flowsTo(g, ['validateRecipient', 'parseUnits']),
    jsonBig([out, out2, f.log]));
  });
  await run(R.reviewNative, async () => {
    let last = null;
    const f = track(fakes({ failoverTo: FAILOVER_EP, minimumFeeRehearsalArmed: true }));
    const progress = () => {
      f.progress();
      last = LAST;
    };
    const out = await flow.reviewRegular({ ...REVIEW_INPUT, lastMax: () => last }, f.effects, progress);
    const send = f.call('prepareEvmSend') ?? [];
    row(R.reviewNative, out.kind === 'quoted' && out.quote === EVM_QUOTE && out.url === FAILOVER_URL &&
      flowsTo(f, ['validateRecipient', 'parseUnits', 'progress', 'withEndpoint', 'amountIsLastMax', 'amountIsLastMax', 'minimumFeeRehearsalArmed', 'prepareEvmSend']) &&
      f.call('withEndpoint')[1] === KEY_CHAIN && same(f.call('amountIsLastMax').slice(1), [LAST, { text: '0.5', from: OWNER, chainId: KEY_CHAIN }]) &&
      f.call('minimumFeeRehearsalArmed')[1] === CAIP2 &&
      same(send.slice(1), [FAILOVER_URL, OWNER, NORMALIZED, AMOUNT, undefined, CAIP2, { fromMax: true, maxReserved: RESERVED, minimumFee: true }]), jsonBig([out, f.log]));
  });
  await run(R.reviewPlain, async () => {
    const f = track(fakes({}));
    await flow.reviewRegular(REVIEW_INPUT, f.effects, f.progress);
    row(R.reviewPlain, same(f.call('prepareEvmSend')?.[7], { fromMax: false }), jsonBig(f.log));
  });
  await run(R.reviewToken, async () => {
    const f = track(fakes({}));
    const out = await flow.reviewRegular({ ...REVIEW_INPUT, token: TOKEN, decimals: 6 }, f.effects, f.progress);
    row(R.reviewToken, out.kind === 'quoted' && out.quote === ERC20_QUOTE && none(f, ['prepareEvmSend']) &&
      same(f.call('prepareErc20Send')?.[1], { url: NODE_URL, from: OWNER, to: NORMALIZED, contract: USDC, amount: AMOUNT, symbol: 'USDC', decimals: 6, chainCaip2: TOKEN_CHAIN }), jsonBig([out, f.log]));
  });
  await run(R.reviewFails, async () => {
    const f = track(fakes({ prepareEvmSend: new Error('node down') }));
    const out = await flow.reviewRegular(REVIEW_INPUT, f.effects, f.progress);
    row(R.reviewFails, out.kind === 'failed' && out.error.message === 'node down' && f.names().includes('progress'), jsonBig([out, f.log]));
  });

  // Max on the regular path.
  const MAX_INPUT = Object.freeze({ recipient: TYPED, token: null, decimals: DECIMALS, from: OWNER, keyChain: KEY_CHAIN });
  await run(R.maxNative, async () => {
    const f = track(fakes({}));
    const out = await flow.maxRegular(MAX_INPUT, f.effects);
    row(R.maxNative, out.kind === 'max' && out.text === `900 at ${DECIMALS}/${DECIMALS}` && out.reserved === RESERVED &&
      flowsTo(f, ['validateRecipient', 'withEndpoint', 'maxEvmSendDetails', 'formatUnits']) && same(f.call('validateRecipient').slice(1), [KEY_CHAIN, TYPED]) &&
      f.call('withEndpoint')[1] === KEY_CHAIN && same(f.call('maxEvmSendDetails').slice(1), [NODE_URL, OWNER, NORMALIZED]), jsonBig([out, f.log]));
  });
  await run(R.maxToken, async () => {
    const f = track(fakes({}));
    const out = await flow.maxRegular({ ...MAX_INPUT, token: TOKEN, decimals: 6 }, f.effects);
    const g = track(fakes({ maxErc20Send: 0n }));
    const zero = await flow.maxRegular({ ...MAX_INPUT, token: TOKEN, decimals: 6 }, g.effects);
    row(R.maxToken, out.kind === 'max' && out.text === '400 at 6/6' && out.reserved === null && same(f.call('maxErc20Send').slice(1), [NODE_URL, OWNER, USDC, NORMALIZED, TOKEN_CHAIN]) &&
      none(f, ['maxEvmSendDetails']) && zero.kind === 'failed' && zero.error.message === 'Your USDC balance is zero.', jsonBig([out, zero.error?.message, f.log]));
  });
  await run(R.maxNoRecipient, async () => {
    const f = track(fakes({ validateRecipient: { ok: false, error: 'x' } }));
    await flow.maxRegular(MAX_INPUT, f.effects);
    const g = track(fakes({ maxEvmSendDetails: { amount: 0n, reserved: RESERVED } }));
    const small = await flow.maxRegular(MAX_INPUT, g.effects);
    row(R.maxNoRecipient, same(f.call('maxEvmSendDetails').slice(1), [NODE_URL, OWNER, undefined]) && small.kind === 'failed' &&
      small.error.message === 'Balance is too small to cover the network fee.', jsonBig([small.error?.message, f.log]));
  });

  // Show on the regular path.
  const SHOW = Object.freeze({ quote: EVM_QUOTE, quotedUrl: QUOTED_URL, from: OWNER, caip2: CAIP2, nativeSymbol: 'test ETH' });
  await run(R.showRegular, async () => {
    const f = track(fakes({}));
    const out = await flow.showRegular(SHOW, f.effects);
    row(R.showRegular, out.kind === 'built' && out.request === COLD_REQUEST &&
      flowsTo(f, ['spendingGateForQuote', 'coldSignTxFromQuote', 'coldSignSummary', 'newColdSignRequestId', 'randomBytes', 'buildColdSignRequest']) &&
      same(f.call('spendingGateForQuote')[1], { chain: CAIP2, owner: OWNER, from: OWNER, quote: EVM_QUOTE, url: QUOTED_URL }) && f.call('coldSignTxFromQuote')[1] === EVM_QUOTE &&
      same(f.call('coldSignSummary')[1], { tx: TX, from: OWNER, nativeSymbol: 'test ETH', fee: 21n }) && f.call('randomBytes')[1] === 4 &&
      same(f.call('buildColdSignRequest')[1], { tx: TX, from: OWNER, summary: 'the summary', requestId: 'id abababab' }), jsonBig([out, f.log]));
  });
  await run(R.showToken, async () => {
    const f = track(fakes({}));
    await flow.showRegular({ ...SHOW, quote: ERC20_QUOTE }, f.effects);
    row(R.showToken, same(f.call('coldSignSummary')[1], { tx: TX, from: OWNER, nativeSymbol: 'test ETH', token: { symbol: 'USDC', decimals: 6 }, fee: 34n }), jsonBig(f.log));
  });
  await run(R.showOver, async () => {
    const f = track(fakes({ spendingGateForQuote: false }));
    const out = await flow.showRegular(SHOW, f.effects);
    row(R.showOver, out.kind === 'over-limit' && flowsTo(f, ['spendingGateForQuote']), jsonBig([out, f.log]));
  });
  await run(R.showGateThrows, async () => {
    const f = track(fakes({ spendingGateForQuote: new Error('limits unreadable') }));
    const thrown = await rejection(flow.showRegular(SHOW, f.effects));
    row(R.showGateThrows, thrown instanceof Error && thrown.message === 'limits unreadable' && flowsTo(f, ['spendingGateForQuote']), jsonBig(f.log));
  });
  await run(R.showReplacement, async () => {
    const f = track(fakes({}));
    const out = await flow.showRegular({ ...SHOW, quote: REPLACEMENT_QUOTE }, f.effects);
    row(R.showReplacement, out.kind === 'built' &&
      flowsTo(f, ['replacementSpendingInput', 'evaluateBeforeSigning', 'confirmSpendingCheck', 'coldSignTxFromQuote', 'coldSignSummary', 'newColdSignRequestId', 'randomBytes', 'buildColdSignRequest']) &&
      same(f.call('replacementSpendingInput')[1], { fee: 55n, from: REPLACED_FROM }) &&
      same(f.call('evaluateBeforeSigning')[1], { scope: { chain: CAIP2, owner: OWNER }, spender: REPLACED_FROM, calls: [], fee: 55n, url: null }) && f.call('confirmSpendingCheck')[1] === CHECK &&
      same(f.call('coldSignSummary')[1], { tx: TX, from: OWNER, nativeSymbol: 'test ETH', fee: 55n, replacement: { action: 'cancel', replaces: PENDING_HASH } }), jsonBig([out, f.log]));
  });
  await run(R.showReplacementUnchecked, async () => {
    const a = track(fakes({ evaluateBeforeSigning: new Error('limits unreadable') }));
    const outA = await flow.showRegular({ ...SHOW, quote: REPLACEMENT_QUOTE }, a.effects);
    const b = track(fakes({ confirmSpendingCheck: new Error('no prompt') }));
    const outB = await flow.showRegular({ ...SHOW, quote: REPLACEMENT_QUOTE }, b.effects);
    const c = track(fakes({ confirmSpendingCheck: false }));
    const outC = await flow.showRegular({ ...SHOW, quote: REPLACEMENT_QUOTE }, c.effects);
    row(R.showReplacementUnchecked, outA.kind === 'spending-unchecked' && outA.error.message === 'limits unreadable' && outB.kind === 'spending-unchecked' &&
      outB.error.message === 'no prompt' && outC.kind === 'over-limit' && [a, b, c].every((f) => none(f, ['buildColdSignRequest', 'spendingGateForQuote'])), jsonBig([outA, outB, outC]));
  });
  await run(R.showFails, async () => {
    const f = track(fakes({ buildColdSignRequest: new Error('no chain id') }));
    const out = await flow.showRegular(SHOW, f.effects);
    row(R.showFails, out.kind === 'failed' && out.error.message === 'no chain id', jsonBig(out));
  });

  // The broadcast.
  await run(R.broadcast, async () => {
    const f = track(fakes({}));
    const out = await flow.broadcastRegular(BROADCAST_INPUT, f.effects, f.progress);
    row(R.broadcast, out.kind === 'sent' && out.sent === SENT && flowsTo(f, ['endpointChange', 'progress', 'coldSignBroadcastQuote', 'sendEvmWithSignature', 'consumeMinimumFeeRehearsal']) &&
      f.call('endpointChange')[1] === QUOTED_URL && f.call('coldSignBroadcastQuote')[1] === EVM_QUOTE &&
      same(f.call('sendEvmWithSignature').slice(1), [QUOTED_URL, OWNER, BROADCAST_QUOTE, SIGNATURE, EXPLORER]) && f.call('consumeMinimumFeeRehearsal')[1] === EVM_QUOTE, jsonBig([out, f.log]));
  });
  await run(R.broadcastMoved, async () => {
    const f = track(fakes({ endpointChange: 'the endpoint moved' }));
    const out = await flow.broadcastRegular(BROADCAST_INPUT, f.effects, f.progress);
    row(R.broadcastMoved, out.kind === 'endpoint-changed' && out.message === 'the endpoint moved' && flowsTo(f, ['endpointChange']), jsonBig([out, f.log]));
  });
  await run(R.broadcastReplacement, async () => {
    const f = track(fakes({}));
    const out = await flow.broadcastRegular({ ...BROADCAST_INPUT, quote: REPLACEMENT_QUOTE }, f.effects, f.progress);
    row(R.broadcastReplacement, out.kind === 'sent' &&
      flowsTo(f, ['endpointChange', 'progress', 'loadPendingRegistry', 'nonceGroups', 'groupForHash', 'checkReplacementBeforeApproval', 'sendEvmReplacementWithSignature', 'replacementSpendingInput', 'recordAcceptedSpend', 'consumeMinimumFeeRehearsal']) &&
      same(f.call('nonceGroups').slice(1), [RECORDS, CAIP2, OWNER]) && f.call('groupForHash')[2] === PENDING_HASH &&
      same(f.call('checkReplacementBeforeApproval').slice(1), [QUOTED_URL, REPLACEMENT_QUOTE, GROUP]) &&
      same(f.call('sendEvmReplacementWithSignature').slice(1), [QUOTED_URL, OWNER, REPLACEMENT_QUOTE, SIGNATURE, EXPLORER]) &&
      same(f.call('replacementSpendingInput')[1], { fee: 55n, from: REPLACED_FROM }) &&
      same(f.call('recordAcceptedSpend')[1], { scope: { chain: CAIP2, owner: OWNER }, spender: REPLACED_FROM, calls: [], fee: 55n, ref: SENT.txid }) && none(f, ['sendEvmWithSignature']), jsonBig([out, f.log]));
  });
  await run(R.broadcastGone, async () => {
    const f = track(fakes({ groupForHash: null }));
    const out = await flow.broadcastRegular({ ...BROADCAST_INPUT, quote: REPLACEMENT_QUOTE }, f.effects, f.progress);
    row(R.broadcastGone, out.kind === 'failed' && out.error.name === 'ReplacementRefusedError' && out.error.message === 'This transaction is no longer listed as pending on this phone. Nothing was sent.' &&
      none(f, ['checkReplacementBeforeApproval', 'sendEvmReplacementWithSignature', 'sendEvmWithSignature', 'consumeMinimumFeeRehearsal']), jsonBig([out.error?.message, f.log]));
  });
  await run(R.broadcastFails, async () => {
    const f = track(fakes({ sendEvmWithSignature: new Error('node refused') }));
    const out = await flow.broadcastRegular(BROADCAST_INPUT, f.effects, f.progress);
    row(R.broadcastFails, out.kind === 'failed' && out.error.message === 'node refused' && none(f, ['consumeMinimumFeeRehearsal']), jsonBig([out, f.log]));
  });

  // The smart account.
  await run(R.bundle, async () => {
    const f = track(fakes({}));
    const out = flow.smartBundle({ config: CONFIG, owner: OWNER, chainIdDecimal: '11155111', nodeUrl: QUOTED_URL }, f.effects);
    let refused = null;
    try {
      flow.smartBundle({ config: null, owner: OWNER, chainIdDecimal: '11155111', nodeUrl: QUOTED_URL }, f.effects);
    } catch (e) {
      refused = e.message;
    }
    let noOwner = null;
    try {
      flow.smartBundle({ config: CONFIG, owner: null, chainIdDecimal: '11155111', nodeUrl: QUOTED_URL }, f.effects);
    } catch (e) {
      noOwner = e.message;
    }
    row(R.bundle, out === BUNDLE && f.calls('createColdOwnerAaClient').length === 1 &&
      same(f.call('createColdOwnerAaClient').slice(1), [CONFIG, { nodeUrl: QUOTED_URL, chainId: 11155111n, ownerAddress: OWNER }]) &&
      refused === 'Smart-account settings are not loaded.' && noOwner === refused, jsonBig([f.log, refused, noOwner]));
  });
  await run(R.readAccount, async () => {
    const f = track(fakes({ failoverTo: FAILOVER_EP }));
    const out = await flow.readSmartAccount({ config: CONFIG, owner: OWNER, chainIdDecimal: '11155111', keyChain: KEY_CHAIN }, f.effects);
    const g = track(fakes({ readColdAaAccount: new Error('node down') }));
    const failedRead = await flow.readSmartAccount({ config: CONFIG, owner: OWNER, chainIdDecimal: '11155111', keyChain: KEY_CHAIN }, g.effects);
    const h = track(fakes({ readColdAaAccount: () => Promise.reject('plain text') }));
    const plain = await flow.readSmartAccount({ config: CONFIG, owner: OWNER, chainIdDecimal: '11155111', keyChain: KEY_CHAIN }, h.effects);
    row(R.readAccount, same(out, { account: ACCOUNT, error: null }) && f.call('withEndpoint')[1] === KEY_CHAIN &&
      same(f.call('createColdOwnerAaClient').slice(1), [CONFIG, { nodeUrl: FAILOVER_URL, chainId: 11155111n, ownerAddress: OWNER }]) &&
      same(f.call('readColdAaAccount').slice(1), [BUNDLE, OWNER]) && same(failedRead, { account: null, error: 'node down' }) && same(plain, { account: null, error: 'plain text' }),
    jsonBig([out, failedRead, plain, f.log]));
  });
  await run(R.reviewSmart, async () => {
    const f = track(fakes({ failoverTo: FAILOVER_EP }));
    const out = await flow.reviewSmart({ ...SMART_INPUT, lastMax: () => SMART_LAST }, f.effects, f.progress);
    row(R.reviewSmart, out.kind === 'quoted' && out.bundle === BUNDLE && out.quote === AA_QUOTE && out.url === FAILOVER_URL &&
      flowsTo(f, ['validateRecipient', 'parseUnits', 'progress', 'withEndpoint', 'bundleFor', 'quoteColdAa']) && f.call('withEndpoint')[1] === KEY_CHAIN &&
      f.call('bundleFor')[1] === FAILOVER_URL && same(f.call('quoteColdAa').slice(1), [BUNDLE, OWNER, { kind: 'native', to: NORMALIZED, amount: AMOUNT, fromMax: true, maxReserved: AA_RESERVED }]),
    jsonBig([out, f.log]));
  });
  await run(R.reviewSmartToken, async () => {
    const f = track(fakes({}));
    await flow.reviewSmart({ ...SMART_INPUT, token: TOKEN, decimals: 6, lastMax: () => SMART_LAST }, f.effects, f.progress);
    row(R.reviewSmartToken, same(f.call('quoteColdAa')?.[3], { kind: 'erc20', token: { contract: USDC, recipient: NORMALIZED, symbol: 'USDC', decimals: 6, chainCaip2: TOKEN_CHAIN, amount: AMOUNT } }), jsonBig(f.log));
  });
  await run(R.reviewSmartNotMax, async () => {
    const results = [];
    for (const last of [{ ...SMART_LAST, owner: REPLACED_FROM }, { ...SMART_LAST, chain: TOKEN_CHAIN }, { ...SMART_LAST, text: '0.6' }, null]) {
      const f = track(fakes({}));
      await flow.reviewSmart({ ...SMART_INPUT, lastMax: () => last }, f.effects, f.progress);
      results.push(f.call('quoteColdAa')?.[3]);
    }
    row(R.reviewSmartNotMax, results.every((t) => same(t, { kind: 'native', to: NORMALIZED, amount: AMOUNT, fromMax: false })), jsonBig(results));
  });
  await run(R.maxSmart, async () => {
    const f = track(fakes({ failoverTo: FAILOVER_EP }));
    const out = await flow.maxSmart({ recipient: TYPED, token: null, decimals: DECIMALS, owner: OWNER, keyChain: KEY_CHAIN }, f.effects);
    const g = track(fakes({ validateRecipient: { ok: false, error: 'x' } }));
    await flow.maxSmart({ recipient: TYPED, token: null, decimals: DECIMALS, owner: OWNER, keyChain: KEY_CHAIN }, g.effects);
    const h = track(fakes({}));
    const token = await flow.maxSmart({ recipient: TYPED, token: TOKEN, decimals: 6, owner: OWNER, keyChain: KEY_CHAIN }, h.effects);
    const z = track(fakes({ maxAaSendDetails: { amount: 0n } }));
    const zero = await flow.maxSmart({ recipient: TYPED, token: null, decimals: DECIMALS, owner: OWNER, keyChain: KEY_CHAIN }, z.effects);
    const zt = track(fakes({ maxAaErc20Send: 0n }));
    const zeroToken = await flow.maxSmart({ recipient: TYPED, token: TOKEN, decimals: 6, owner: OWNER, keyChain: KEY_CHAIN }, zt.effects);
    row(R.maxSmart, out.kind === 'max' && out.text === `800 at ${DECIMALS}/${DECIMALS}` && out.reserved === AA_RESERVED && f.call('bundleFor')[1] === FAILOVER_URL &&
      same(f.call('maxAaSendDetails').slice(1), [BUNDLE, OWNER, NORMALIZED]) && same(g.call('maxAaSendDetails').slice(1), [BUNDLE, OWNER, OWNER]) &&
      token.kind === 'max' && token.text === '300 at 6/6' && same(h.call('maxAaErc20Send').slice(1), [BUNDLE, OWNER, { contract: USDC, recipient: NORMALIZED, symbol: 'USDC', decimals: 6, chainCaip2: TOKEN_CHAIN }]) &&
      zero.kind === 'failed' && zero.error.message === 'The smart account balance is too small to cover the network fee.' &&
      zeroToken.kind === 'failed' && zeroToken.error.message === "The smart account's USDC balance is zero.", jsonBig([out, token, f.log]));
  });
  await run(R.showSmart, async () => {
    const f = track(fakes({}));
    const out = await flow.showSmart(SHOW_SMART_INPUT, f.effects, f.progress);
    row(R.showSmart, out.kind === 'built' && out.request === AA_REQUEST && flowsTo(f, ['endpointChange', 'spendingGateForQuote', 'progress', 'nowSeconds', 'prepareColdAaRequest']) &&
      f.call('endpointChange')[1] === QUOTED_URL && same(f.call('spendingGateForQuote')[1], { chain: CAIP2, owner: OWNER, from: OWNER, quote: AA_QUOTE, url: QUOTED_URL }) &&
      same(f.call('prepareColdAaRequest')[1], { bundle: BUNDLE, owner: OWNER, quote: AA_QUOTE, nowSeconds: NOW_S, nativeSymbol: 'test ETH' }), jsonBig([out, f.log]));
  });
  await run(R.showSmartRefused, async () => {
    const a = track(fakes({ endpointChange: 'moved' }));
    const outA = await flow.showSmart(SHOW_SMART_INPUT, a.effects, a.progress);
    const b = track(fakes({ spendingGateForQuote: false }));
    const outB = await flow.showSmart(SHOW_SMART_INPUT, b.effects, b.progress);
    const c = track(fakes({ spendingGateForQuote: new Error('limits unreadable') }));
    const thrown = await rejection(flow.showSmart(SHOW_SMART_INPUT, c.effects, c.progress));
    const d = track(fakes({ prepareColdAaRequest: new Error('fee floor rose') }));
    const outD = await flow.showSmart(SHOW_SMART_INPUT, d.effects, d.progress);
    row(R.showSmartRefused, outA.kind === 'endpoint-changed' && outA.message === 'moved' && flowsTo(a, ['endpointChange']) && outB.kind === 'over-limit' &&
      flowsTo(b, ['endpointChange', 'spendingGateForQuote']) && thrown instanceof Error && thrown.message === 'limits unreadable' && none(c, ['progress', 'prepareColdAaRequest']) &&
      outD.kind === 'failed' && outD.error.message === 'fee floor rose', jsonBig([outA, outB, outD]));
  });
  await run(R.submit, async () => {
    const f = track(fakes({}));
    const out = await flow.submitSmart(SUBMIT_INPUT, f.effects, f.progress);
    row(R.submit, out.kind === 'submitted' && out.userOpHash === OP_HASH &&
      flowsTo(f, ['nowSeconds', 'coldAaRequestExpired', 'endpointChange', 'progress', 'nowSeconds', 'spendingInputForQuote', 'submitColdAa', 'spendingInputForQuote', 'recordAcceptedSpend']) &&
      same(f.call('coldAaRequestExpired').slice(1), [AA_REQUEST, NOW_S]) && f.call('endpointChange')[1] === QUOTED_URL &&
      same(f.call('spendingInputForQuote').slice(1), [AA_QUOTE, OWNER]) &&
      same(f.call('submitColdAa')[1], { bundle: BUNDLE, request: AA_REQUEST, quote: AA_QUOTE, signatureText: 'the signature text', nowSeconds: NOW_S, spend: { chain: CAIP2, owner: OWNER, ...AA_SPEND } }) &&
      same(f.call('recordAcceptedSpend')[1], { scope: { chain: CAIP2, owner: OWNER }, ...AA_SPEND, ref: OP_HASH }), jsonBig([out, f.log]));
  });
  await run(R.submitExpired, async () => {
    const a = track(fakes({ coldAaRequestExpired: true }));
    const outA = await flow.submitSmart(SUBMIT_INPUT, a.effects, a.progress);
    const b = track(fakes({}));
    const outB = await flow.submitSmart({ ...SUBMIT_INPUT, quotedUrl: null }, b.effects, b.progress);
    const c = track(fakes({ endpointChange: 'moved' }));
    const outC = await flow.submitSmart(SUBMIT_INPUT, c.effects, c.progress);
    row(R.submitExpired, outA.kind === 'expired' && flowsTo(a, ['nowSeconds', 'coldAaRequestExpired']) && outB.kind === 'nothing' && flowsTo(b, ['nowSeconds', 'coldAaRequestExpired']) &&
      outC.kind === 'endpoint-changed' && outC.message === 'moved' && flowsTo(c, ['nowSeconds', 'coldAaRequestExpired', 'endpointChange']), jsonBig([outA, outB, outC]));
  });
  await run(R.submitFails, async () => {
    const f = track(fakes({ submitColdAa: new Error('bundler refused') }));
    const out = await flow.submitSmart(SUBMIT_INPUT, f.effects, f.progress);
    row(R.submitFails, out.kind === 'failed' && out.error.message === 'bundler refused' && none(f, ['recordAcceptedSpend']), jsonBig([out, f.log]));
  });
  await run(R.wait, async () => {
    const f = track(fakes({}));
    const out = await flow.waitForOperation({ bundle: BUNDLE, userOpHash: OP_HASH }, f.effects);
    const g = track(fakes({ waitForAaReceipt: new Error('no receipt') }));
    const late = await flow.waitForOperation({ bundle: BUNDLE, userOpHash: OP_HASH }, g.effects);
    row(R.wait, same(out, { kind: 'found', summary: { success: true, txHash: BUNDLE_TX } }) && same(f.call('waitForAaReceipt').slice(1), [BUNDLE, OP_HASH, { timeoutMs: 120_000, pollMs: 3_000 }]) &&
      same(late, { kind: 'timeout' }), jsonBig([out, late, f.log]));
  });
  await run(R.receipt, async () => {
    const pending = { userOpHash: OP_HASH, receiptState: 'pending', success: null, txHash: null };
    const other = { ...pending, userOpHash: `0x${'0f'.repeat(32)}` };
    const found = { kind: 'found', summary: { success: false, txHash: BUNDLE_TX } };
    row(R.receipt, flow.receiptApplied(null, OP_HASH, found) === null && flow.receiptApplied(other, OP_HASH, found) === other &&
      same(flow.receiptApplied(pending, OP_HASH, found), { userOpHash: OP_HASH, receiptState: 'found', success: false, txHash: BUNDLE_TX }) &&
      same(flow.receiptApplied(pending, OP_HASH, { kind: 'timeout' }), { userOpHash: OP_HASH, receiptState: 'timeout', success: null, txHash: null }) &&
      flow.receiptApplied(other, OP_HASH, { kind: 'timeout' }) === other, '');
  });
  await run(R.replaceTest, async () => {
    row(R.replaceTest, flow.isReplacement(REPLACEMENT_QUOTE) && !flow.isReplacement(EVM_QUOTE) && !flow.isReplacement(ERC20_QUOTE) && !flow.isReplacement(null) &&
      !flow.isReplacement({ ...ERC20_QUOTE, replacement: {} }), '');
  });
  await run(R.table, async () => {
    const A = flow.COLD_SIGN_PHASE_AFTER;
    row(R.table, same(A, {
      back: 'form',
      replacement: { quoted: 'review', failed: 'form' },
      review: { quoting: 'quoting', quoted: 'review', failed: 'form' },
      show: { built: 'show', back: 'review' },
      broadcast: { 'endpoint-changed': 'form', sending: 'sending', sent: 'success', failed: 'show' },
      smartReview: { quoting: 'quoting', quoted: 'aa-review', failed: 'form' },
      smartShow: { preparing: 'aa-preparing', built: 'aa-show' },
      smartSubmit: { sending: 'aa-sending', submitted: 'aa-success', failed: 'aa-show' },
    }), jsonBig(A));
  });
  row(R.noSigner, allLogs.length >= 40 && allLogs.every((f) => none(f, SIGNER_NAMES)), `${allLogs.length} runs`);
  return rows;
}

const FLOW = await import(pathToFileURL(join(APP_ROOT, FLOW_FILE)).href);
const REAL_ROWS = await stepRows(FLOW);
for (const [name, ok, detail] of REAL_ROWS) check(name, ok, detail);

const flowMutants = mutantLoader({ root: APP_ROOT, tag: 'cold-sign-flow' });
/** A mutant of cold-sign-flow.ts, caught when the row named `rowName` fails on it. */
async function flowMutant(what, pairs, rowName) {
  const name = `MUTANT (${what}) is caught by "${rowName}"`;
  if (!REAL_ROWS.some(([n]) => n === rowName)) {
    check(name, false, `no row named ${rowName}`);
    return;
  }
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

const SMART_GATES = "  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n  const allowed = await spendingGateForQuote({ chain: caip2, owner, from: owner, quote, url: quotedUrl });\n  if (!allowed) return { kind: 'over-limit' };\n  progress();\n";
for (const [what, pairs, rowName] of [
  // The endpoint.
  ["the endpoint read under the network of the moment's id instead of the key's", [['    currentUrl = (await getEndpoint(keyChain))?.url ?? null;', "    currentUrl = (await getEndpoint('eip155:11155111'))?.url ?? null;"]], R.endpoint],
  ['an endpoint that cannot be read taken as the quoted one', [['  } catch {\n    currentUrl = null;\n  }\n  return quoteEndpointChange(quotedUrl, currentUrl);', '  } catch {\n    currentUrl = quotedUrl;\n  }\n  return quoteEndpointChange(quotedUrl, currentUrl);']], R.endpointUnread],
  // The replacement's quote.
  ["the replacement's groups read on the key's id instead of the network of the moment", [['    const group = groupForHash(nonceGroups(reg.records, caip2, from), target.hash);', '    const group = groupForHash(nonceGroups(reg.records, keyChain, from), target.hash);']], R.replacement],
  ['the replacement priced for the other action', [['    const quote = await prepareEvmReplacement(url, group, target.action, caip2);', "    const quote = await prepareEvmReplacement(url, group, target.action === 'cancel' ? 'speed-up' : 'cancel', caip2);"]], R.replacement],
  ['a hash no longer pending priced anyway', [["    if (!group) throw refused('This transaction is no longer listed as pending on this phone. Nothing was prepared.');\n", '']], R.replacementGone],
  // Review.
  ['the recipient checked after the amount is read', [["  const validation = validateRecipient(keyChain, input.recipient);\n  if (!validation.ok) return { kind: 'invalid-recipient', detail: validation.error };\n  let amount: bigint;\n  try {\n    amount = parseUnits(input.amountText, input.decimals);\n    if (amount <= 0n) throw new Error('Enter an amount greater than zero.');\n  } catch (error) {\n    return { kind: 'invalid-amount', error };\n  }\n",
    "  let amount: bigint;\n  try {\n    amount = parseUnits(input.amountText, input.decimals);\n    if (amount <= 0n) throw new Error('Enter an amount greater than zero.');\n  } catch (error) {\n    return { kind: 'invalid-amount', error };\n  }\n  const validation = validateRecipient(keyChain, input.recipient);\n  if (!validation.ok) return { kind: 'invalid-recipient', detail: validation.error };\n"]], R.reviewRecipient],
  ['an amount of zero accepted', [["    if (amount <= 0n) throw new Error('Enter an amount greater than zero.');\n  } catch (error) {\n    return { kind: 'invalid-amount', error };", "  } catch (error) {\n    return { kind: 'invalid-amount', error };"]], R.reviewAmount],
  ['the recipient as typed sent instead of the checked one', [["  return { kind: 'ok', to: validation.normalized, amount };", "  return { kind: 'ok', to: input.recipient, amount };"]], R.reviewNative],
  ['the coin quoted on the key\'s id instead of the network of the moment', [['          prepareEvmSend(ep.url, from, to, amount, undefined, caip2, {', '          prepareEvmSend(ep.url, from, to, amount, undefined, keyChain, {']], R.reviewNative],
  ['the quote asked before the progress is reported', [["  const { to, amount } = form;\n  progress();\n  try {\n    // The Send screen's quotes", "  const { to, amount } = form;\n  try {\n    // The Send screen's quotes"], ["    return { kind: 'quoted', quote: outcome.value, url: outcome.endpoint.url };", "    progress();\n    return { kind: 'quoted', quote: outcome.value, url: outcome.endpoint.url };"]], R.reviewNative],
  ['the Max figure read before the quote is asked', [['      const last = lastMax();\n', ''], ["  const form = checkForm(input, { validateRecipient, parseUnits, keyChain });\n  if (form.kind !== 'ok') return form;\n  const { to, amount } = form;\n  progress();\n  try {\n    // The Send", "  const form = checkForm(input, { validateRecipient, parseUnits, keyChain });\n  if (form.kind !== 'ok') return form;\n  const { to, amount } = form;\n  const last = lastMax();\n  progress();\n  try {\n    // The Send"]], R.reviewNative],
  ["a Max's reservation not passed", [['{ maxReserved: last.reserved }', '{}']], R.reviewNative],
  ['the rehearsal asked on the key\'s id', [['            ...(minimumFeeRehearsalArmed(caip2) ? { minimumFee: true } : {}),', '            ...(minimumFeeRehearsalArmed(keyChain) ? { minimumFee: true } : {}),']], R.reviewNative],
  ['the quote returned with the endpoint before the failover', [["    return { kind: 'quoted', quote: outcome.value, url: outcome.endpoint.url };", "    return { kind: 'quoted', quote: outcome.value, url: 'https://node.example/rpc' };"]], R.reviewNative],
  ['a token quoted as the coin', [['    const outcome = await withEndpoint<EvmSendQuote | Erc20SendQuote>(keyChain, (ep: UsableEndpoint) => {\n      const last = lastMax();\n      return token\n', '    const outcome = await withEndpoint<EvmSendQuote | Erc20SendQuote>(keyChain, (ep: UsableEndpoint) => {\n      const last = lastMax();\n      return !token\n']], R.reviewToken],
  ["a token quoted on the network of the moment instead of its own", [['            chainCaip2: token.assetId.chainId,\n          })', '            chainCaip2: caip2,\n          })']], R.reviewToken],
  // Max.
  ['Max estimated to the recipient as typed', [['    const to = validation.ok ? validation.normalized : undefined;', '    const to = validation.ok ? recipient : undefined;']], R.maxNative],
  ['a token\'s Max read of the token\'s network as its contract', [['maxErc20Send(ep.url, from, token.assetId.reference, to, token.assetId.chainId)', 'maxErc20Send(ep.url, from, token.assetId.chainId, to, token.assetId.chainId)']], R.maxToken],
  ['a zero token balance accepted', [['      if (max <= 0n) throw new Error(`Your ${token.symbol} balance is zero.`);\n', '']], R.maxToken],
  // Show.
  ["the spending gate asked on the key's id", [['    allowed = await spendingGateForQuote({ chain: caip2, owner: from, from, quote, url: quotedUrl });', "    allowed = await spendingGateForQuote({ chain: 'eip155:1', owner: from, from, quote, url: quotedUrl });"]], R.showRegular],
  ['the request built whatever the spending limits say', [["  if (!allowed) return { kind: 'over-limit' };\n  try {\n    const tx = coldSignTxFromQuote(quote);", '  try {\n    const tx = coldSignTxFromQuote(quote);']], R.showOver],
  ['the request built before the spending limits are asked', [["  let allowed: boolean;\n  if (isReplacement(quote)) {", "  coldSignTxFromQuote(quote);\n  let allowed: boolean;\n  if (isReplacement(quote)) {"]], R.showRegular],
  ['a gate that throws caught as over the limit', [['    allowed = await spendingGateForQuote({ chain: caip2, owner: from, from, quote, url: quotedUrl });', '    allowed = await spendingGateForQuote({ chain: caip2, owner: from, from, quote, url: quotedUrl }).catch(() => false);']], R.showGateThrows],
  ["the replacement's spending checked for the watched address instead of the replaced sender", [['    const spend = replacementSpendingInput({ fee: quote.fee, from: quote.replacement.from });\n    try {', '    const spend = replacementSpendingInput({ fee: quote.fee, from });\n    try {']], R.showReplacement],
  ["the replacement's spending checked on the network it was reviewed on", [['        scope: { chain: caip2, owner: from },\n        spender: spend.spender,\n        calls: spend.calls,\n        fee: spend.fee,\n        url: null,', '        scope: { chain: quote.replacement.chain, owner: from },\n        spender: spend.spender,\n        calls: spend.calls,\n        fee: spend.fee,\n        url: null,']], R.showReplacement],
  ['a declined confirm taken as within the limits', [['      allowed = await confirmSpendingCheck(check);', '      allowed = (await confirmSpendingCheck(check)) || true;']], R.showReplacementUnchecked],
  ['a token summarized as the coin', [["      ...(quote.kind === 'erc20' ? { token: { symbol: quote.symbol, decimals: quote.decimals } } : {}),", '']], R.showToken],
  ["the summary without the replacement's action", [['{ replacement: { action: quote.replacement.recordedAction, replaces: quote.replacement.replaces } }', '{ replacement: { action: quote.replacement.recordedAction === \'cancel\' ? \'speed-up\' : \'cancel\', replaces: quote.replacement.replaces } }']], R.showReplacement],
  ['the request id made without random bytes', [['requestId: newColdSignRequestId((n) => randomBytes(n))', 'requestId: newColdSignRequestId((n) => new Uint8Array(n))']], R.showRegular],
  // The broadcast.
  ['the broadcast reported before the endpoint is compared', [["  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n  progress();\n  try {\n    let sent: SendResult;", "  progress();\n  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n  try {\n    let sent: SendResult;"]], R.broadcastMoved],
  ['a changed endpoint ignored at the broadcast', [["  if (changed) return { kind: 'endpoint-changed', message: changed };\n  progress();\n  try {\n    let sent: SendResult;", '  void changed;\n  progress();\n  try {\n    let sent: SendResult;']], R.broadcastMoved],
  ['the broadcast sent from the address that sent the transaction replaced (the review\'s) instead of the watched address of the moment', [['      sent = await sendEvmReplacementWithSignature(quotedUrl, from, quote, signature, explorerTxBase);', '      sent = await sendEvmReplacementWithSignature(quotedUrl, quote.replacement.from, quote, signature, explorerTxBase);']], R.broadcastReplacement],
  ["the replacement's groups read on the network it was reviewed on instead of the network of the moment", [['      const group = groupForHash(nonceGroups(reg.records, caip2, from), quote.replacement.replaces);', '      const group = groupForHash(nonceGroups(reg.records, quote.replacement.chain, from), quote.replacement.replaces);']], R.broadcastReplacement],
  ['the replacement sent without its check before the send', [['      await checkReplacementBeforeApproval(quotedUrl, quote, group);\n', '']], R.broadcastReplacement],
  ['a replacement no longer pending sent anyway', [["      if (!group) throw refused('This transaction is no longer listed as pending on this phone. Nothing was sent.');\n", '']], R.broadcastGone],
  ['the replacement\'s spend recorded without its transaction id', [['        ref: sent.txid,', "        ref: '',"]], R.broadcastReplacement],
  ['the signature sent through the endpoint of now instead of the quoted one', [['      sent = await sendEvmWithSignature(quotedUrl, from, coldSignBroadcastQuote(quote), signature, explorerTxBase);', "      sent = await sendEvmWithSignature('https://node.example/rpc', from, coldSignBroadcastQuote(quote), signature, explorerTxBase);"]], R.broadcast],
  ['the quote sent as it is instead of its broadcast form', [['      sent = await sendEvmWithSignature(quotedUrl, from, coldSignBroadcastQuote(quote), signature, explorerTxBase);', '      sent = await sendEvmWithSignature(quotedUrl, from, quote as EvmSendQuote, signature, explorerTxBase);']], R.broadcast],
  ['the rehearsal consumed before the send', [['    let sent: SendResult;\n    if (isReplacement(quote)) {', '    consumeMinimumFeeRehearsal(quote);\n    let sent: SendResult;\n    if (isReplacement(quote)) {']], R.broadcastFails],
  ['a replacement broadcast as a new send', [['    let sent: SendResult;\n    if (isReplacement(quote)) {', '    let sent: SendResult;\n    if (!isReplacement(quote)) {']], R.broadcastReplacement],
  // The smart account.
  ['the bundle made with no settings', [["  if (!config || !owner) throw new Error('Smart-account settings are not loaded.');\n", '']], R.bundle],
  ["the bundle made on the network's id as text", [['  return effects.createColdOwnerAaClient(config, { nodeUrl, chainId: BigInt(chainIdDecimal), ownerAddress: owner });', '  return effects.createColdOwnerAaClient(config, { nodeUrl, chainId: chainIdDecimal as unknown as bigint, ownerAddress: owner });']], R.bundle],
  ["the smart account's reading through the endpoint before the failover", [['readColdAaAccount(createColdOwnerAaClient(config, { nodeUrl: ep.url, chainId: BigInt(chainIdDecimal), ownerAddress: owner }), owner),', "readColdAaAccount(createColdOwnerAaClient(config, { nodeUrl: 'https://node.example/rpc', chainId: BigInt(chainIdDecimal), ownerAddress: owner }), owner),"]], R.readAccount],
  ["a smart-account Max figure taken whatever its owner", [['  const fromMax = last !== null && last.text === amountText && last.owner === owner && last.chain === caip2;', '  const fromMax = last !== null && last.text === amountText && last.chain === caip2;']], R.reviewSmartNotMax],
  ["a smart-account Max figure taken whatever its network", [['  const fromMax = last !== null && last.text === amountText && last.owner === owner && last.chain === caip2;', '  const fromMax = last !== null && last.text === amountText && last.owner === owner;']], R.reviewSmartNotMax],
  ["the smart account's operation quoted for a token as the coin", [['        token\n          ? {\n              kind: \'erc20\',', '        !token\n          ? {\n              kind: \'erc20\',']], R.reviewSmartToken],
  ["the smart account's bundle made on the endpoint before the failover", [['      const bundle = bundleFor(ep.url);\n      const lastNow = lastMax();', "      const bundle = bundleFor('https://node.example/rpc');\n      const lastNow = lastMax();"]], R.reviewSmart],
  ["the smart account's Max estimated to nobody instead of the owner", [['    const to = validation.ok ? validation.normalized : owner;', "    const to = validation.ok ? validation.normalized : '';"]], R.maxSmart],
  ['the smart account\'s spending limits asked before the endpoint is compared', [[SMART_GATES, "  const allowed = await spendingGateForQuote({ chain: caip2, owner, from: owner, quote, url: quotedUrl });\n  if (!allowed) return { kind: 'over-limit' };\n  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n  progress();\n"]], R.showSmart],
  ["the smart account's request prepared whatever the spending limits say", [[SMART_GATES, "  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n  await spendingGateForQuote({ chain: caip2, owner, from: owner, quote, url: quotedUrl });\n  progress();\n"]], R.showSmartRefused],
  ["the smart account's request prepared without the time of now", [['    const request = await prepareColdAaRequest({ bundle, owner, quote, nowSeconds: nowSeconds(), nativeSymbol });', '    const request = await prepareColdAaRequest({ bundle, owner, quote, nowSeconds: 0, nativeSymbol });']], R.showSmart],
  ['the endpoint compared before the expiry at Submit', [["  if (coldAaRequestExpired(request, nowSeconds())) return { kind: 'expired' };\n  if (!quotedUrl) return { kind: 'nothing' };\n  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n",
    "  if (!quotedUrl) return { kind: 'nothing' };\n  const changed = await endpointChange(quotedUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n  if (coldAaRequestExpired(request, nowSeconds())) return { kind: 'expired' };\n"]], R.submitExpired],
  ['an expired request submitted', [["  if (coldAaRequestExpired(request, nowSeconds())) return { kind: 'expired' };\n", '']], R.submitExpired],
  ['a changed endpoint ignored at Submit', [["  if (changed) return { kind: 'endpoint-changed', message: changed };\n  progress();\n  try {\n    const { userOpHash }", '  void changed;\n  progress();\n  try {\n    const { userOpHash }']], R.submitExpired],
  ["the submission's spend counted on the key's id", [['      spend: { chain: caip2, owner, ...spendingInputForQuote(quote, owner) },', "      spend: { chain: 'eip155:1', owner, ...spendingInputForQuote(quote, owner) },"]], R.submit],
  ['the spend recorded before the submission', [['    const { userOpHash } = await submitColdAa({', '    void recordAcceptedSpend({ scope: { chain: caip2, owner }, ...spendingInputForQuote(quote, owner), ref: \'\' });\n    const { userOpHash } = await submitColdAa({']], R.submitFails],
  ['the spend recorded without the operation\'s hash', [['      ref: userOpHash,', "      ref: '',"]], R.submit],
  ['the receipt waited for a shorter time', [['{ timeoutMs: 120_000, pollMs: 3_000 }', '{ timeoutMs: 60_000, pollMs: 3_000 }']], R.wait],
  ['a failed wait for the receipt thrown instead of a time-out', [['  } catch {\n    return { kind: \'timeout\' };\n  }', "  } catch (e) {\n    throw e;\n  }"]], R.wait],
  ["a receipt applied to another operation's result", [['  if (!(prev && prev.userOpHash === userOpHash)) return prev;\n', '  if (!prev) return prev;\n']], R.receipt],
  ['a time-out kept as found', [["  if (outcome.kind === 'timeout') return { ...prev, receiptState: 'timeout' };\n", '']], R.receipt],
  // The paths and the table.
  ['a token quote taken for a replacement', [["  return q !== null && q.kind === 'evm' && 'replacement' in q;", "  return q !== null && 'replacement' in q;"]], R.replaceTest],
  ["a phase of the flow's table changed: a failed broadcast goes to the form", [["  broadcast: { 'endpoint-changed': 'form', sending: 'sending', sent: 'success', failed: 'show' },", "  broadcast: { 'endpoint-changed': 'form', sending: 'sending', sent: 'success', failed: 'form' },"]], R.table],
]) {
  await flowMutant(what, pairs, rowName);
}

// ---------------------------------------------------------------------------
// 4. What cold-sign-flow.ts loads and reaches
// ---------------------------------------------------------------------------

console.log('\ncheck-cold-sign-flow: 4. cold-sign-flow.ts loads and reaches nothing of React Native, AsyncStorage, the key vault or the device prompt');
{
  const NATIVE = /^(react-native|@react-native-async-storage\/async-storage|expo-secure-store|expo-local-authentication)(\/|$)/;
  // The wallet provider is WalletContext.tsx and the hooks it is composed of (wallet-provider-source.mjs).
  const VAULT_FILES = ['src/wallet/storage.ts', 'src/wallet/store-keys.ts', 'src/wallet/biometric.ts', ...WALLET_PROVIDER_FILES];
  // Loading cold-sign-flow.ts loads nothing: its import closure (every file it imports at run time, and every file
  // those import) is the file itself, with no package. Its type imports are erased.
  const closureOf = (q) => q.importClosure(FLOW_FILE);
  const c = closureOf(appSource);
  check('cold-sign-flow.ts loads nothing at run time: its import closure is the file itself, with no package and no dynamic load',
    json(c.files) === json([FLOW_FILE]) && c.packages.length === 0 && c.dynamic.length === 0 && c.unresolved.length === 0, json(c));
  const helperImport = appSource.withOverlay({
    'src/screens/coldSign/moved-call-mutant.ts': "import { readPhrase } from '../../wallet/storage';\nexport const moved = readPhrase;\n",
    [FLOW_FILE]: appSource.withCallInjected(FLOW_FILE, null, { importLine: "import { moved } from './moved-call-mutant';", statement: 'void moved;' }),
  });
  check('mutant caught: storage.ts imported by a new file that cold-sign-flow.ts imports', closureOf(helperImport).files.includes('src/wallet/storage.ts'));
  const nativeImport = appSource.withOverlay({ [FLOW_FILE]: `import { Alert } from 'react-native';\n${readApp(FLOW_FILE)}` });
  check('mutant caught: cold-sign-flow.ts importing react-native', closureOf(nativeImport).packages.some((p) => NATIVE.test(p.module)), json(closureOf(nativeImport).packages));
  // Every effect cold-sign-flow.ts uses comes in as a parameter (the list "cold sign: cold-sign-flow.ts" names each
  // one); nothing it runs, in itself or in any app file it calls, reaches React Native, AsyncStorage, the secure
  // store, the device prompt's module or the key vault.
  const rows = reachCheckRows(appSource, {
    label: 'cold-sign-flow.ts: no React Native, AsyncStorage, key vault, device prompt or signer',
    rel: FLOW_FILE,
    forbidden: (n) => NATIVE.test(n) || /^(readPhrase|loadMnemonic|mnemonicToSeed|readSecureItem|AsyncStorage|signWith|requireLocalAuth|afterDeviceApproval)$/.test(n),
    forbiddenFile: (f) => VAULT_FILES.includes(f),
    mutant: [
      { name: 'Alert', from: 'react-native', call: (n) => `${n}.alert('x')` },
      { name: 'requireLocalAuth', from: '../../wallet/biometric', call: (n) => `${n}('x')` },
      { name: 'readPhrase', from: '../../wallet/storage', call: (n) => `${n}('x')` },
    ],
    expected: blindSpotList('cold sign: cold-sign-flow.ts'),
    listName: '"cold sign: cold-sign-flow.ts"',
  });
  for (const [name, ok, detail] of rows) check(name, ok, detail);
}

console.log(`\ncheck-cold-sign-flow: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
