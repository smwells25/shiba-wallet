// Entirely OFFLINE: the Send screen's flow, held to a record of what the
// screen did before its flow is separated from its layout.
//
// The Send screen sends the coin of one chain (Ethereum or another EVM test
// network, Bitcoin or Bitcoin signet, Dogecoin, Solana or Solana devnet), a
// tracked token or an NFT, from a regular account or, on an EVM network, from
// the smart account (with the owner's key, with the network fee paid in USDC,
// or signed with a passkey). Every send passes the same gates in the same
// order before anything is signed: the quote's endpoint compared with the one
// the wallet would use now, the bundler's check of a smart-account quote, the
// spending limits on an EVM send, the device prompt (none on the passkey
// path, whose platform prompt is the send's own), and only then the wallet's
// signWith, which opens the key.
//
//   0. The rules of the helper's stand-in React and loader, on which the
//      record rests (flow-trace-probe.mjs). When one does not hold, the rest
//      of this suite is not run.
//   1. The record (fixtures/send-trace-before.json): the screen run under
//      Node by send-trace.mjs (the Send screen's table on flow-trace.mjs; see
//      the headers of both), scenario by scenario. Every scenario of the
//      current tree must give the same trace: every call of a stand-in, in
//      order and with its arguments (the endpoints, the quotes, the Max
//      figures, the sends, the smart account's client, check, send and
//      receipt, the USDC fee and the passkey, the names, the contacts, the
//      spending gate and its answer, the device prompt and its answer, the
//      wallet's signWith and the opening of a key), every state set, in order
//      and with its value, the headers and buttons of the view after each
//      step, the renders it took, and what the view draws. Then, by
//      behaviour, in every scenario: no key before the device prompt, the
//      order of the gates before every signature for every family and
//      source, a cancelled prompt or a refusal of the spending gate ending
//      the send; and today's behaviour where the account or the network
//      changes between the review and the send, and where a gate throws,
//      recorded as it is (the rows named TODAY'S BEHAVIOUR).
//   2. The helper's own rules (what the table loads and refuses, its
//      additions to flow-trace.mjs, the trace's keys, the signer it hands
//      out), the world's values kept apart, and the import closures of the
//      send step and of the quoting: each loads no file and no package, so
//      neither can open a key; the key is opened only inside the wallet's
//      signWith, which the screen hands in. Mutants of the helper's rules and
//      of the closures are here, beside the rows they fail.
//
// The mutants of the screen's parts (the screen's file, its send step,
// src/screens/send/send-flow.ts, and its quoting,
// src/screens/send/quote-flow.ts), each planted in the part that holds its
// anchor and held to the row above that it names, are in two suites of their
// own, so that no one suite comes near the CI runner's time limit:
// check-send-flow-key-mutants.mjs (the key read moved before the device
// prompt for every family and source, against the row NO KEY BEFORE THE
// DEVICE PROMPT) and check-send-flow-mutants.mjs (the gates moved or dropped
// for every family and source, the refusals that do not end the send, and
// mutants of the screen's steps caught by the record). The rules the three
// suites share are in send-flow-rules.mjs.
//
// A mutant that cannot be built is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-send-flow.mjs
//
// The record is taken from the tree before the flow is separated with
//
//   node scripts/check-send-flow.mjs --record
//
// which refuses a tree that has src/screens/send/send-flow.ts, a scenario that
// could not be run, and a scenario that does not give the same trace twice. It
// is not brought up to date from a later tree: a change of what the screen
// does is a change of the record, made and reviewed on its own.

import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, failed, passed } from './harness.mjs';
import { APP_ROOT, appSource } from './source-query.mjs';
import { WALLET_PROVIDER_FILES } from './wallet-provider-source.mjs';
import { flowTrace, scenarioConfusableProblems } from './flow-trace.mjs';
import * as FLOW_TRACE from './flow-trace.mjs';
import { probeRows } from './flow-trace-probe.mjs';
import { SEND_TABLE, SEND_WORLD_RULE, T, WORLD_CONSTANTS, runScenario, scenarios, screenFilesLoaded, withListIds } from './send-trace.mjs';
import {
  ENDS, EXPECTED_GATES, FIXTURE_FILE, FLOW_FILE, KEY_OPENINGS, KEY_SENDS, NO_KEY, QUOTE_FILE, SCREEN_FILE, SENDS,
  endProblems, firstDifference, json, keyProblems, readApp, sendsByFamily, theRecord, tracesOf,
} from './send-flow-rules.mjs';

if (process.argv.includes('--record')) {
  if (existsSync(join(APP_ROOT, FLOW_FILE))) {
    console.error(`refused: this tree has ${FLOW_FILE}; the record is taken only from the tree before the flow is separated`);
    process.exit(1);
  }
  const traces = await tracesOf();
  // An unhandled rejection is today's behaviour where a gate throws (see the TODAY'S BEHAVIOUR rows); a scenario
  // that could not be run is refused.
  const broken = Object.entries(traces).filter(([, t]) => t.some((e) => e[0] === 'error'));
  if (broken.length > 0) {
    console.error(`refused: ${broken.length} scenario(s) could not be run: ${broken.map(([name, t]) => `${name}: ${json(t.find((e) => e[0] === 'error'))}`).join('; ')}`);
    process.exit(1);
  }
  const again = await tracesOf();
  const unsteady = Object.keys(traces).filter((name) => json(traces[name]) !== json(again[name]));
  if (unsteady.length > 0) {
    console.error(`refused: ${unsteady.length} scenario(s) gave another trace when run again: ${unsteady.join('; ')}`);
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

console.log("check-send-flow: 0. the rules of the helper's stand-in React and loader, on which the record rests");
const RULES = await probeRows(FLOW_TRACE);
for (const [name, ok, detail] of RULES) check(`the helper's rule: ${name}`, ok, detail);
if (RULES.some(([, ok]) => !ok)) {
  check('the record is compared only through a helper that keeps the rules above', false, 'the rest of this suite was not run');
  console.log(`\ncheck-send-flow: ${passed} passed, ${failed} failed`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 1. The record
// ---------------------------------------------------------------------------

console.log('\ncheck-send-flow: 1. every scenario as recorded; no key before the device prompt; the order of the gates for every family and source; today\'s behaviour');
const RECORD = theRecord();
const NOW = await tracesOf();
check('the record and the scenarios name the same scenarios', json(Object.keys(RECORD)) === json(Object.keys(NOW)),
  `record ${Object.keys(RECORD).length}, scenarios ${Object.keys(NOW).length}`);
for (const [name, want] of Object.entries(RECORD)) {
  const got = NOW[name] ?? [];
  check(`as recorded: ${name}`, firstDifference(want, got) === '', firstDifference(want, got));
}
check('the record holds no scenario that did not run', Object.values(RECORD).every((t) => !t.some((e) => e[0] === 'error')),
  json(Object.entries(RECORD).filter(([, t]) => t.some((e) => e[0] === 'error')).map(([n]) => n)));
{
  // The drawn elements' React keys are held under `listId` (send-trace.mjs withListIds), whole.
  const given = [['Screen', { key: 'send-form' }, { keyboardShouldPersistTaps: 'handled' }], ['View', { key: 'a prop named key', x: 1 }], ['Text', { accessibilityRole: 'header' }, 'Sent']];
  const want = [['Screen', { listId: 'send-form' }, { keyboardShouldPersistTaps: 'handled' }], ['View', { key: 'a prop named key', x: 1 }], ['Text', { accessibilityRole: 'header' }, 'Sent']];
  const renamed = (f) => json(f(given)) === json(want);
  check("withListIds: an element's key is held as { listId }, whole; props and texts as they are", renamed(withListIds));
  check('…mutant caught: the key left under its own name', !renamed((d) => d));
  check('…mutant caught: the key shortened', !renamed((d) => withListIds(d).map((e) => e.map((p, i) => (i === 1 && p?.listId ? { listId: p.listId.slice(0, 4) } : p)))));
  /** The drawn elements of `traces` that hold their React key under `key`, and how many hold one as a listId. */
  const listIdProblems = (traces) => {
    let keyed = 0;
    let listed = 0;
    for (const t of Object.values(traces)) for (const e of t) if (e[0] === 'drawn') for (const el of e[1]) {
      const head = el[1];
      if (head && typeof head === 'object' && Object.keys(head).length === 1 && Object.hasOwn(head, 'key')) keyed += 1;
      if (typeof head?.listId === 'string') listed += 1;
    }
    return keyed === 0 && listed > 0 ? '' : `under "key" ${keyed}, as a listId ${listed}`;
  };
  check('the record and every run hold the drawn keys as listId (no hex value after the word "key" for the secret scan)',
    listIdProblems(RECORD) === '' && listIdProblems(NOW) === '', `${listIdProblems(RECORD)} / ${listIdProblems(NOW)}`);
  const asDrawnOfWrites = Object.fromEntries(Object.entries(NOW).map(([n, t]) => [n, t.map((e) => (e[0] === 'drawn' ? ['drawn', e[1].map((el) => el.map((p, i) => (i === 1 && p?.listId !== undefined ? { key: p.listId } : p)))] : e))]));
  check('…mutant caught: the runs drawn as drawnOf writes them (the field named key)', listIdProblems(asDrawnOfWrites) !== '');
}

// ---- No key before the device prompt, held by behaviour over every scenario (keyProblems: send-flow-rules.mjs).
{
  const problems = keyProblems(NOW);
  const signed = Object.values(NOW).filter((t) => t.some((e) => e[0] === 'call' && e[1] === 'signWith')).length;
  const opened = Object.values(NOW).filter((t) => t.some((e) => e[0] === 'call' && KEY_OPENINGS.includes(e[1]))).length;
  check(NO_KEY, problems.length === 0 && signed >= 40 && opened >= 40, `${problems.slice(0, 3).join('; ')} (scenarios that call signWith ${signed}, that open a key ${opened})`);
}

// ---- A cancelled device prompt, or a spending gate that refuses, ends the send (endProblems: send-flow-rules.mjs).
{
  const problems = endProblems(NOW);
  const cancelled = Object.values(NOW).filter((t) => t.some((e) => e[0] === 'auth' && e[1] === 'cancel')).length;
  const refused = Object.values(NOW).filter((t) => t.some((e) => e[0] === 'spending' && e[1] === false)).length;
  check(ENDS, problems.length === 0 && cancelled >= 8 && refused >= 6, `${problems.slice(0, 3).join('; ')} (scenarios with a cancelled prompt ${cancelled}, with a refusal of the gate ${refused})`);
}

// ---- The order of the gates before every signature, per family and source (EXPECTED_GATES: send-flow-rules.mjs).
const BY_FAMILY = sendsByFamily(NOW);
for (const [family, want] of Object.entries(EXPECTED_GATES)) {
  const sends = BY_FAMILY[family] ?? [];
  const wrong = sends.filter((s) => json(s.gates) !== json(want));
  check(`GATE ORDER (${family}): in every scenario that sends (${sends.length}), from the final press to the send: ${want.join(' → ')}`,
    sends.length > 0 && wrong.length === 0, wrong.length > 0 ? `${wrong[0].name}: ${json(wrong[0].gates)}` : 'no scenario sends');
}
check('every send of every scenario is of a family above', Object.keys(BY_FAMILY).every((f) => Object.hasOwn(EXPECTED_GATES, f)), json(Object.keys(BY_FAMILY)));

// ---- Today's behaviour, recorded and unchanged.
const eventsFrom = (t, from) => {
  const plain = t.filter((e) => e[0] !== 'drawn');
  const i = plain.findIndex(from);
  return i < 0 ? [] : plain.slice(i);
};
const inOrder = (events, want) => {
  let i = 0;
  for (const e of events) if (i < want.length && want[i](e)) i += 1;
  return i === want.length;
};
const isCall = (name, test = () => true) => (e) => e[0] === 'call' && e[1] === name && test(e[2]);
const isSet = (name, test = () => true) => (e) => e[0] === 'set' && e[1] === name && test(e[2]);
const isPress = (title) => (e) => e[0] === 'press' && e[1] === title;
const ACCOUNT_CHANGED = 'The active account changed after this was prepared, so nothing was signed. Review it again from the account you want to use.';
const brief = (events) => json(events.map((e) => e.slice(0, 2)).slice(0, 24));
{
  // The account is not compared with the review's before the device prompt: the prompt is asked and the phrase opened
  // before the derivation of the key refuses (signWith is given the review's address).
  const cases = [
    ['evm: the account changed between the review and the send', T.sendEvm, 'confirm'],
    ['btc: the account changed between the review and the send', T.sendBtc, 'confirm'],
    ['doge: the account changed between the review and the send', T.sendDoge, 'confirm'],
    ['sol: the account changed between the review and the send', T.sendSol, 'confirm'],
    ['token: the account changed between the review and the send', T.sendUsdc, 'confirm'],
    ['aa: the account changed between the review and the send', T.aaSendEvm, 'form'],
  ];
  for (const [name, press, back] of cases) {
    const after = eventsFrom(NOW[name] ?? [], (e) => e[0] === 'wallet');
    const ok = inOrder(after, [
      isPress(press),
      isCall('requireLocalAuth'),
      (e) => e[0] === 'auth' && e[1] === 'ok',
      isCall('signWith', (a) => a[1] === WORLD_CONSTANTS.OWN0 || a[1] !== WORLD_CONSTANTS.OWN1),
      isCall('readPhrase'),
      isCall('Alert.alert', (a) => a[1] === ACCOUNT_CHANGED),
      isSet('phase', (v) => v === back),
    ]) && !after.some((e) => e[0] === 'call' && KEY_SENDS.includes(e[1]));
    check(`TODAY'S BEHAVIOUR (the account changed between the review and the send; recorded, not changed): "${name}" asks the device prompt and opens the phrase before the key's derivation refuses; nothing is sent, back to the ${back}`, ok, brief(after));
  }
  const pk = 'passkey: the account changed between the review and the send';
  const after = eventsFrom(NOW[pk] ?? [], (e) => e[0] === 'wallet');
  const ok = inOrder(after, [isPress(T.passkeySendEvm), isCall('spendingGateForQuote', (a) => a[0].owner === WORLD_CONSTANTS.OWN0), isCall('sendPasskeyCalls'), isSet('phase', (v) => v === 'success')]);
  check(`TODAY'S BEHAVIOUR (the account changed before the passkey's send; recorded, not changed): "${pk}" sends from the review's smart account (Account 1's) while Account 2 is active; nothing compares the account on this path`, ok, brief(after));
}
{
  // A change of network between the review and the send is caught only through the endpoint's URL.
  const refused = [
    ['evm: the network changed between the review and the send', T.sendEvm],
    ['aa: the network changed between the review and the send', T.aaSendEvm],
    ['signet: the switch turned off between the review and the send', T.sendBtc],
  ];
  for (const [name, press] of refused) {
    const after = eventsFrom(NOW[name] ?? [], (e) => e[0] === 'wallet');
    const ok = inOrder(after, [isPress(press), isCall('getEndpoint'), isCall('Alert.alert', (a) => a[0] === 'Please review again'), (e) => e[0] === 'view' && e[1].buttons.includes(T.review)])
      && !after.some((e) => e[0] === 'call' && ['requireLocalAuth', 'signWith', ...SENDS].includes(e[1]));
    check(`TODAY'S BEHAVIOUR (the network changed between the review and the send; recorded, not changed): "${name}" is refused by the endpoint's URL before any prompt (the network itself is not compared)`, ok, brief(after));
  }
  const name = 'evm: the network changed between the review and the send, one endpoint for both (an override)';
  const after = eventsFrom(NOW[name] ?? [], (e) => e[0] === 'wallet');
  const ok = inOrder(after, [
    isPress(T.sendEvm),
    isCall('spendingGateForQuote', (a) => a[0].chain === WORLD_CONSTANTS.BASE_SEPOLIA),
    isCall('requireLocalAuth'),
    isCall('sendEvm', (a) => a[2].chainId === '11155111n' && String(a[3]).includes('basescan')),
    isSet('phase', (v) => v === 'success'),
  ]);
  check(`TODAY'S BEHAVIOUR (the network changed between the review and the send, one endpoint URL for both; recorded, not changed): "${name}" sends the review's Ethereum Sepolia quote, the spending gate counts it on Base Sepolia, and the explorer link is Base Sepolia's`, ok, brief(after));
}
{
  // A gate that throws ends in an unhandled rejection: nothing is said on screen and the confirm stays.
  const THROWN = ['evm: the device prompt throws', 'evm: the spending gate fails', 'btc: the device prompt throws', 'aa: the device prompt throws', 'closed: while the device prompt is shown, then it fails'];
  const withRejection = Object.entries(NOW).filter(([, t]) => t.some((e) => e[0] === 'unhandled rejection')).map(([n]) => n);
  check(`TODAY'S BEHAVIOUR (a device prompt that throws, or a spending gate that fails; recorded, not changed): exactly these scenarios end in an unhandled rejection: ${THROWN.join('; ')}`,
    json(withRejection.sort()) === json([...THROWN].sort()), json(withRejection));
  const silent = THROWN.slice(0, 4).every((n) => {
    const t = NOW[n] ?? [];
    const at = t.findIndex((e) => e[0] === 'unhandled rejection');
    return at > 0 && !t.slice(at).some((e) => isCall('Alert.alert')(e) || isCall('signWith')(e));
  });
  check("TODAY'S BEHAVIOUR (recorded, not changed): after such a rejection no alert is shown and nothing is signed; the confirm stays on view", silent);
}
{
  const titled = Object.values(NOW).flat().filter((e) => isCall('navigation.setOptions')(e)).map((e) => e[2][0].title);
  check("TODAY'S BEHAVIOUR (recorded, not changed): on Ethereum Sepolia the screen's title reads \"Send ETH\" (the slot's symbol) while its button reads \"Send test ETH\"",
    titled.includes('Send ETH') && Object.values(NOW).some((t) => t.some((e) => e[0] === 'view' && e[1].buttons.includes(T.sendEvm))));
}

// ---------------------------------------------------------------------------
// 2. The helper's own rules, the world's values, and the import closures of the send step and the quoting
// ---------------------------------------------------------------------------

console.log("\ncheck-send-flow: 2. the helper's rules; the world's values kept apart; the import closures of the send step and the quoting");

check("the helper compiles the screen's own file, its send step and its quoting, and no other", json(screenFilesLoaded()) === json([SCREEN_FILE, FLOW_FILE, QUOTE_FILE]), json(screenFilesLoaded()));
{
  /** The first event of a scenario run with `line` put first in the screen's file. */
  const firstEventWith = async (line) => (await runScenario(scenarios()['evm: the form as it opens'], { overlay: { [SCREEN_FILE]: `${line}\n${readApp(SCREEN_FILE)}` } }))[0];
  const noStandIn = await firstEventWith("import { readPhrase } from '../wallet/storage';");
  check('the helper refuses an import it has no stand-in for (the key vault, imported by the screen)',
    noStandIn[0] === 'error' && /no stand-in for the module src\/wallet\/storage\.ts/.test(noStandIn[1]), json(noStandIn));
  const noName = await firstEventWith("import { notAFunctionOfSend } from '../wallet/send';");
  check('the helper refuses a name its stand-in does not have', noName[0] === 'error' && /has no notAFunctionOfSend/.test(noName[1]), json(noName));
  const nowhere = await firstEventWith("import { x } from '../wallet/no-such-module';");
  check('the helper refuses an import that does not resolve', nowhere[0] === 'error' && /does not resolve/.test(nowhere[1]), json(nowhere));
  // flow-trace.mjs's table field namespaceModules: the screen's namespace import of the clipboard module is given,
  // any other is refused, and without the field the clipboard's is refused too.
  const otherNamespace = await firstEventWith("import * as Tokens from '../wallet/tokens';\nvoid Tokens;");
  check("flow-trace.mjs namespaceModules: a namespace import of a module the table does not name is refused",
    otherNamespace[0] === 'error' && /imports \.\.\/wallet\/tokens as a namespace/.test(otherNamespace[1]), json(otherNamespace));
  check('flow-trace.mjs namespaceModules: the screen\'s namespace import of the clipboard module is given (every scenario ran)',
    Object.values(NOW).every((t) => t[0]?.[0] !== 'error') && readApp(SCREEN_FILE).includes("import * as Clipboard from '../wallet/clipboard';"));
  const without = flowTrace({ ...SEND_TABLE, namespaceModules: undefined });
  const refused = (await without.runScenario(scenarios()['evm: the form as it opens']))[0];
  check('…MUTANT (the table without namespaceModules) is caught: the clipboard\'s namespace import is refused',
    refused[0] === 'error' && /imports \.\.\/wallet\/clipboard as a namespace/.test(refused[1]), json(refused));
  const copied = (NOW['aa: the address copied'] ?? []).find(isCall('Clipboard.setStringAsync'));
  check('the copy of the smart-account address reaches the clipboard stand-in through the namespace, with the address', copied?.[2]?.[0] === WORLD_CONSTANTS.SMART, json(copied));
  // flow-trace.mjs's navigation stand-in: replace is recorded with the route and its parameters.
  const replaced = (NOW["request: pasted for a token replaces the screen with the token's"] ?? []).find(isCall('navigation.replace'));
  check('flow-trace.mjs navigation.replace: recorded with the route and its parameters (a payment request for a token)',
    replaced?.[2]?.[0] === 'Send' && replaced?.[2]?.[1]?.tokenId === WORLD_CONSTANTS.USDC_ASSET && replaced?.[2]?.[1]?.request?.recipient === WORLD_CONSTANTS.TO, json(replaced));
}
{
  // send-trace.mjs's timers: setTimeout records its delay (the name lookup's pause and the copy note's).
  const timers = (name) => (NOW[name] ?? []).filter((e) => e[0] === 'timer').map((e) => e[1]);
  check("send-trace.mjs's timers: the name lookup's pause (450 ms) and the copy note's (2000 ms) are recorded",
    timers('name: looked up, reviewed and sent').includes(450) && timers('aa: the address copied').includes(2000), `${json(timers('name: looked up, reviewed and sent'))} ${json(timers('aa: the address copied'))}`);
  // send-trace.mjs's signWith: the signer handed to a send holds the address only; no key byte is in any trace.
  const signers = new Set();
  for (const t of Object.values(NOW)) for (const e of t) if (e[0] === 'call') for (const a of json(e[2]).match(/#signer [^"]*/g) ?? []) signers.add(a);
  const leaked = Object.values(NOW).some((t) => /privateKey|secretKey|"sign":/.test(json(t)));
  check("send-trace.mjs's signWith: every signer a send receives is shown as \"#signer <address>\", of Account 1, Account 2 or the imported key; no trace holds a key's field",
    signers.size >= 4 && !leaked && [...signers].every((s) => /^#signer \S+$/.test(s)), `${json([...signers])} leaked ${leaked}`);
  const watch = eventsFrom(NOW['evm: a watch-only account active at the send'] ?? [], (e) => e[0] === 'wallet');
  check("send-trace.mjs's signWith refuses a watch-only account before any key is opened (the app's own assertAccountCanSign)",
    inOrder(watch, [isCall('signWith'), isCall('Alert.alert')]) && !watch.some(isCall('readPhrase')), brief(watch));
  const imported = NOW['evm: an imported account sends'] ?? [];
  check("send-trace.mjs's signWith opens the imported key, not the phrase, for an imported account",
    imported.some(isCall('importedKeyVault.read')) && !imported.some(isCall('readPhrase')) && imported.some(isCall('sendEvm')));
}
{
  // The values of the world that a step could pass in place of one another are distinct in every world the scenarios make.
  const problems = scenarioConfusableProblems(SEND_WORLD_RULE, scenarios());
  check("the world's confusable values are distinct in every scenario (SEND_WORLD_RULE)", problems.length === 0, problems.slice(0, 5).join('; '));
}

// ---- The send step and the quoting open no key: each loads nothing at run time (planted in the file named).
{
  const NATIVE = /^(react-native|@react-native-async-storage\/async-storage|expo-secure-store|expo-local-authentication)(\/|$)/;
  // The files that hold or can open a key: the key vault, its keys, the device prompt's module, the imported-key
  // code and the wallet provider (WalletContext.tsx and the hooks it is composed of, wallet-provider-source.mjs).
  const KEY_FILES = ['src/wallet/storage.ts', 'src/wallet/store-keys.ts', 'src/wallet/biometric.ts', 'src/wallet/imported-keys.ts', ...WALLET_PROVIDER_FILES];
  // Loading send-flow.ts or quote-flow.ts loads nothing: the import closure of each (every file it imports at run
  // time, and every file those import) is the file itself, with no package. Their type imports are erased; every
  // function they call, the wallet's signWith among them, is handed in by the screen.
  for (const FILE of [FLOW_FILE, QUOTE_FILE]) {
    const base = FILE.split('/').pop();
    const closureOf = (q) => q.importClosure(FILE);
    const loadsNothing = (c) => json(c.files) === json([FILE]) && c.packages.length === 0 && c.dynamic.length === 0 && c.unresolved.length === 0;
    const c = closureOf(appSource);
    check(`${base} opens no key: its import closure is the file itself, with no package, no dynamic load, and none of the key vault, its keys, the device prompt, the imported-key code or the wallet provider`,
      loadsNothing(c) && !c.files.some((f) => KEY_FILES.includes(f)), json(c));
    /** A mutant of the closure: caught when the row above fails and the closure holds what the mutant brought in. */
    const closureMutant = (what, overlay, brought) => {
      const m = closureOf(appSource.withOverlay(overlay));
      check(`MUTANT (${what}) [planted in ${base}] fails the row "${base} opens no key"`, !loadsNothing(m) && brought(m), json(m));
    };
    closureMutant(`storage.ts imported by a new file that ${base} imports`, {
      'src/screens/send/moved-call-mutant.ts': "import { readPhrase } from '../../wallet/storage';\nexport const moved = readPhrase;\n",
      [FILE]: appSource.withCallInjected(FILE, null, { importLine: "import { moved } from './moved-call-mutant';", statement: 'void moved;' }),
    }, (m) => m.files.includes('src/wallet/storage.ts'));
    closureMutant(`${base} importing the imported-key code`, {
      [FILE]: appSource.withCallInjected(FILE, null, { importLine: "import { importedKeyBytes } from '../../wallet/imported-keys';", statement: 'void importedKeyBytes;' }),
    }, (m) => m.files.includes('src/wallet/imported-keys.ts'));
    closureMutant(`${base} importing the wallet provider`, {
      [FILE]: appSource.withCallInjected(FILE, null, { importLine: "import { useWallet } from '../../wallet/WalletContext';", statement: 'void useWallet;' }),
    }, (m) => m.files.includes('src/wallet/WalletContext.tsx'));
    closureMutant(`${base} importing the device prompt by value`, {
      [FILE]: appSource.withCallInjected(FILE, null, { importLine: "import { requireLocalAuth as prompt } from '../../wallet/biometric';", statement: 'void prompt;' }),
    }, (m) => m.files.includes('src/wallet/biometric.ts'));
    closureMutant(`${base} importing react-native`, { [FILE]: `import { Alert as NativeAlert } from 'react-native';\nvoid NativeAlert;\n${readApp(FILE)}` },
      (m) => m.packages.some((p) => NATIVE.test(p.module)));
    if (FILE === QUOTE_FILE) {
      // A quote function imported by value, in place of the one the screen hands in, brings the wallet's send module
      // and the storage it reads with it.
      closureMutant(`${base} importing a quote function by value`, {
        [FILE]: appSource.withCallInjected(FILE, null, { importLine: "import { prepareEvmSend as quoteNow } from '../../wallet/send';", statement: 'void quoteNow;' }),
      }, (m) => m.files.includes('src/wallet/send.ts') && m.files.includes('src/wallet/store-keys.ts'));
    }
  }
}

console.log(`\ncheck-send-flow: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
