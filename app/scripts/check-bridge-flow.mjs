// Entirely OFFLINE: the Bridge screen's flow, held to a record of what the
// screen did before its flow was separated from its layout.
//
// The screen moves test ETH (LayerZero through Stargate) or USDC (Circle
// CCTP) from the active test network, the SOURCE, to another test network,
// the DESTINATION: it quotes the providers, prepares the transfer for its
// confirm (from the regular account, with the exact USDC approval first when
// one is needed, or as one smart-account operation), sends it, keeps a record
// of it, follows the record, and from a stored record sends the step that
// completes a transfer on the destination network (CCTP's mint, or Stargate's
// delivery transaction). The flow (the phase type, the transitions and each
// step that has an effect) lives in src/screens/bridge/bridge-flow.ts, plain
// TypeScript that receives every effect it uses;
// src/screens/bridge/useBridgeFlow.ts binds it to React state, supplies the
// real effects and hands every message to one presenter;
// src/screens/BridgeScreen.tsx loads what the screen shows and lays the views
// out.
//
//   0. The rules of the helper's stand-in React and loader, on which the
//      record rests (flow-trace-probe.mjs). When one does not hold, the rest
//      of this suite is not run.
//   1. The record (fixtures/bridge-trace-before.json): the screen run under
//      Node by bridge-trace.mjs (Bridge's table on flow-trace.mjs; see the
//      headers of both), scenario by scenario, from the tree before the flow
//      was separated. Every scenario of the current tree must give the same
//      trace: every call of the wallet, the endpoint, the readers of both
//      networks, the quotes and preparations, the stored transfers and their
//      tracking, the device prompt, the signature, the sends and the alerts,
//      in order and with its arguments; every state set, in order and with
//      its value; the timers; the headers and buttons of the view the person
//      lands on after each step, the renders it took, and what the view draws
//      (every element and the props it is given). Then today's behaviour
//      where the active network changes in Settings while a confirm is
//      open and its button is pressed, with the new network's endpoint at
//      the quote's address or at another one, recorded as it is (the rows
//      named TODAY'S BEHAVIOUR).
//   2. The helper's own rules (its refusal of an import it has no stand-in
//      for), the world's values kept apart, and mutants of the screen's files
//      caught by the record: among them the paying account handed the other
//      value, and the source network's node, chain or account handed where
//      the destination's is expected, and the reverse.
//   3. Each step function of bridge-flow.ts run with recording fakes whose
//      confusable arguments have distinct values (the source and the
//      destination network, the key's id, the account of the moment, the
//      account the quote was prepared from, the smart account, the recipient,
//      a stored record's sender and recipient, the endpoints): its gates in
//      the order the old handlers had them, the signature last, nothing
//      signed or sent when a gate refuses, and each argument passed on; with
//      planted mutants of bridge-flow.ts, each caught by a named line.
//   4. bridge-flow.ts loads nothing and reaches nothing of React Native,
//      AsyncStorage, the key vault, the device prompt or the signer, with
//      mutants.
//
// A mutant that cannot be built is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-bridge-flow.mjs
//
// The record was taken from the tree before the flow was separated with
//
//   node scripts/check-bridge-flow.mjs --record
//
// which refuses a tree that has src/screens/bridge/bridge-flow.ts. A later
// tree brings it up to date in two cases only, by the modes of
// flow-rerecord.mjs (whose header says each condition):
//
//   node scripts/check-bridge-flow.mjs --re-record
//
// when only what the screen draws changed: it refuses, and writes nothing,
// unless the scenarios are the same and every event other than the drawing
// (and a view's headers) is the record's; it prints each view drawn
// differently. And
//
//   node scripts/check-bridge-flow.mjs --add-scenarios
//
// for a scenario new in bridge-trace.mjs, run on the screen code the record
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
import { BRIDGE_WORLD_RULE, WORLD_CONSTANTS, runScenario, scenarios, screenFilesLoaded } from './bridge-trace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'bridge-trace-before.json');
const FLOW_FILE = 'src/screens/bridge/bridge-flow.ts';
const HOOK_FILE = 'src/screens/bridge/useBridgeFlow.ts';
const SCREEN_FILE = 'src/screens/BridgeScreen.tsx';
const SUMMARY_FILE = 'src/screens/bridge/bridge-summary.ts';
const readApp = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');
const json = (v) => JSON.stringify(v);
const jsonBig = (v) => JSON.stringify(v ?? null, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x));
/** The app's network profiles (OP Sepolia's explorer) and its send module (the title of the endpoint-changed alert). */
const EVM_CHAIN_PROFILES = await import(pathToFileURL(join(APP_ROOT, 'src/config/evm-chain.ts')).href);
const SEND_MODULE = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/send.ts')).href);

/** The traces of every scenario of a tree (with `overlay` texts in place of files). */
async function tracesOf(overlay = null) {
  const out = {};
  for (const [name, scenario] of Object.entries(scenarios())) out[name] = await runScenario(scenario, { overlay });
  return out;
}

// The scenarios whose recorded trace holds an unhandled rejection: the old
// handlers let a throwing device prompt escape (the prompt is asked outside
// their try, and each is called as `void handler()`, the smart account's under
// `void prePrompt.guard.run`).
const EXPECTED_UNHANDLED = new Set(['regular: the prompt throws', 'approve: the prompt throws', 'smart: the prompt throws', 'mint: the prompt throws']);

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
await reRecordCommand({ argv: process.argv, who: 'check-bridge-flow', fixtureFile: FIXTURE_FILE, flowFile: FLOW_FILE, appRoot: APP_ROOT, tracesOf: () => tracesOf() });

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

console.log("check-bridge-flow: 0. the rules of the helper's stand-in React and loader, on which the record rests");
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

console.log('\ncheck-bridge-flow: 1. every scenario as recorded before the flow was separated');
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
{
  // A press on a confirm left open while the active network changed in Settings. The press compares only the
  // address the quote came from with the current endpoint's (quoteEndpointChange), never the quote's network, so what
  // it does depends on whether the new network's endpoint has the quote's address (see bridge-trace.mjs's header: in
  // the table's world every network answers at one address unless a step gives another). What each press does today
  // is recorded here by name and not changed: a later repair that compares the network changes these rows.
  const { OP_SEPOLIA, NODE_URL, MOVED_URL } = WORLD_CONSTANTS;
  const OP_EXPLORER = EVM_CHAIN_PROFILES.EVM_OP_SEPOLIA.explorerTxBase;
  const afterPress = (name) => {
    const t = NOW[name] ?? [];
    const i = t.map((e) => e[0]).lastIndexOf('press');
    return i < 0 ? [] : t.slice(i + 1);
  };
  const callsOf = (after, fn) => after.filter((e) => e[0] === 'call' && e[1] === fn).map((e) => e[2]);
  const setsOf = (after, key) => after.filter((e) => e[0] === 'set' && e[1] === key).map((e) => e[2]);
  const lastView = (after) => after.filter((e) => e[0] === 'view').at(-1)?.[1] ?? { headers: [], buttons: [] };
  const brief = (after) => json(after.filter((e) => e[0] !== 'drawn')).slice(0, 700);
  const SIGNING = ['requireLocalAuth', 'signWith', 'broadcastStamped', 'sendEvm', 'sendAa', 'recordBridgeTransfer'];
  const signsNothing = (after) => !after.some((e) => e[0] === 'call' && SIGNING.includes(e[1]));
  const noAlert = (after) => callsOf(after, 'Alert.alert').length === 0;
  const SAME = '(the active network changed from Ethereum Sepolia to OP Sepolia on an open confirm, the new network\'s endpoint at the quote\'s address; recorded, not changed)';
  const OTHER = '(the active network changed from Ethereum Sepolia to OP Sepolia on an open confirm, the new network\'s endpoint at another address; recorded, not changed)';

  const send = 'regular: the active network changed on the confirm, then Send (the same URL)';
  {
    const after = afterPress(send);
    const ok = json(callsOf(after, 'quoteEndpointChange')) === json([[NODE_URL, NODE_URL]])
      && json(callsOf(after, 'spendingGateForQuote').map((a) => a[0]?.chain)) === json([OP_SEPOLIA])
      && callsOf(after, 'signWith').length === 1
      && json(callsOf(after, 'sendEvm').map((a) => a[3])) === json([OP_EXPLORER])
      && callsOf(after, 'recordBridgeTransfer').length === 1
      && json(setsOf(after, 'sentNetwork')) === json([OP_SEPOLIA])
      && setsOf(after, 'phase').at(-1) === 'success' && noAlert(after);
    check(`TODAY'S BEHAVIOUR ${SAME}: "${send}" passes the endpoint compare and signs and sends the quote made on Ethereum Sepolia; the spending check is asked for OP Sepolia, the explorer link is OP Sepolia's, and the screen's network of the sent transfer is OP Sepolia (the stored record keeps the plan's Ethereum Sepolia)`, ok, brief(after));
  }
  const approve = 'approve: the active network changed on the approval step, then Approve (the same URL)';
  {
    const after = afterPress(approve);
    const ok = json(callsOf(after, 'quoteEndpointChange')) === json([[NODE_URL, NODE_URL]])
      && callsOf(after, 'signWith').length === 1
      && json(callsOf(after, 'sendEvm').map((a) => a[3])) === json([OP_EXPLORER])
      && callsOf(after, 'prepareBridgeSend').length === 1
      && setsOf(after, 'phase').at(-1) === 'confirm' && noAlert(after);
    check(`TODAY'S BEHAVIOUR ${SAME}: "${approve}" passes the endpoint compare, signs and sends the approval with OP Sepolia's explorer link, then quotes the burn and shows its confirm`, ok, brief(after));
  }
  for (const name of [send, approve].map((n) => n.replace('(the same URL)', '(another URL)'))) {
    const after = afterPress(name);
    const ok = json(callsOf(after, 'quoteEndpointChange')) === json([[NODE_URL, MOVED_URL]])
      && json(callsOf(after, 'Alert.alert').map((a) => a[0])) === json([SEND_MODULE.QUOTE_ENDPOINT_CHANGED_TITLE])
      && signsNothing(after)
      && json(setsOf(after, 'formError')) === json(['Please review again.'])
      && setsOf(after, 'phase').at(-1) === 'form' && lastView(after).headers.includes('Asset to bridge');
    check(`TODAY'S BEHAVIOUR ${OTHER}: "${name}" is refused by the endpoint compare before any prompt, with the alert "${SEND_MODULE.QUOTE_ENDPOINT_CHANGED_TITLE}", and goes back to the form`, ok, brief(after));
  }
  for (const name of ['(approval and burn; the same URL)', '(approval and burn; another URL)'].map((tail) => `smart: the active network changed on the confirm, then the operation ${tail}`)) {
    const after = afterPress(name);
    const ok = json(after.filter((e) => e[0] === 'call').map((e) => e[1])) === json(['guard.run'])
      && !after.some((e) => e[0] === 'set' || e[0] === 'unhandled rejection')
      && lastView(after).buttons.some((b) => b.endsWith('from your smart account'));
    check(`TODAY'S BEHAVIOUR ${name.endsWith('another URL)') ? OTHER : SAME}: "${name}" does nothing and says nothing: the change switched the smart account off, so the press finds no smart-account session and returns before the endpoint compare; the confirm stays on view`, ok, brief(after));
  }
}

// ---------------------------------------------------------------------------
// 2. The helper's own rules, the world's values, and mutants of the screen's files
// ---------------------------------------------------------------------------

console.log("\ncheck-bridge-flow: 2. the helper's rules; the world's values kept apart; mutants of the screen's files caught by the record");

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
  const firstEventWith = async (line) => (await runScenario(scenarios()['form: Ethereum Sepolia, mounted (test ETH)'], { overlay: { [HOOK_FILE]: `${line}\n${readApp(HOOK_FILE)}` } }))[0];
  const noStandIn = await firstEventWith("import { readPhrase } from '../../wallet/storage';");
  check('the helper refuses an import it has no stand-in for (the key vault, imported by the hook)',
    noStandIn[0] === 'error' && /no stand-in for the module src\/wallet\/storage\.ts/.test(noStandIn[1]), json(noStandIn));
  const noName = await firstEventWith("import { notAFunctionOfBridges } from '../../wallet/aa';");
  check('the helper refuses a name its stand-in does not have',
    noName[0] === 'error' && /has no notAFunctionOfBridges/.test(noName[1]), json(noName));
  const nowhere = await firstEventWith("import { x } from '../../wallet/no-such-module';");
  check('the helper refuses an import that does not resolve', nowhere[0] === 'error' && /does not resolve/.test(nowhere[1]), json(nowhere));
}

const REGULAR_DONE = 'regular: review, send, then the explorer and Done';
const APPROVE_DONE = 'approve: approve, the burn quoted after it, send, then Done';
const SMART_DONE = 'smart: test ETH, one operation, the receipt found, then Done';
const MINT_SWITCH = 'mint: from a stored record, switch to the receiving network, prepare, mint';
const MINT_AT_MOUNT = 'mint: on the receiving network at mount, prepared, then Back';
const MINT_BY_OTHER = 'mint: a transfer the smart account sent to itself, minted by the regular account';
const RETRY_BY_OTHER = 'retry: a transfer the smart account sent, delivered by the regular account';
const GET_QUOTES = 'form: Get quotes';
const SENT_NOW = 'sent now: a USDC transfer, tracked to attested, then minted from its record';
{
  // React Native renders a state set made after an await on a later task, so
  // two sets with only microtasks between them land in one render, and a
  // task between them gives two. The record holds the render counts, so the
  // second is a difference and the first is not.
  const SETS = '        setResult(outcome.sent);\n        setPhase(AFTER.send.sent);';
  const withHop = (hop) => applyPairs(HOOK_FILE, readApp(HOOK_FILE), [[SETS, SETS.replace('\n        setPhase(', `\n        await ${hop};\n        setPhase(`)]]).text;
  const micro = withHop('Promise.resolve()');
  const macro = withHop('new Promise((r) => setImmediate(r))');
  const microDiffs = micro === null ? ['mutant not built'] : await differing({ [HOOK_FILE]: micro }, [REGULAR_DONE]);
  check("the helper's rule: a set after one more microtask lands in the same render (no difference)", microDiffs.length === 0, microDiffs[0]);
  const macroDiffs = macro === null ? [] : await differing({ [HOOK_FILE]: macro }, [REGULAR_DONE]);
  check("the helper's rule: a set after another task is another render (a difference)", macroDiffs.length > 0, macro === null ? 'mutant not built' : 'no difference');
}
{
  // The values of the world that a step could pass in place of one another (the two owners and the two smart
  // accounts, the pools and contracts, the networks and the key's id, the endpoints, the amounts) are distinct in
  // every world the scenarios make, so a swap of one for another shows in the record.
  const problems = scenarioConfusableProblems(BRIDGE_WORLD_RULE, scenarios());
  check("the world's confusable values are distinct in every scenario (BRIDGE_WORLD_RULE)", problems.length === 0, problems.slice(0, 5).join('; '));
}

// What each step is handed, in the screen's own files.
await screenMutant('the smart-account confirm calling the operation outside the pre-prompt guard',
  SCREEN_FILE, [['const onAaSendTap = () => void prePrompt.guard.run((step) => onAaSend(step));', 'const onAaSendTap = () => void onAaSend(() => {});']],
  ['smart: the prompt refused']);
// The screen's presenter, as written in the screen.
const PRESENTER = 'present: (...alert) => Alert.alert(...alert),';
await screenMutant('the presenter dropping the detail of a message', SCREEN_FILE, [[PRESENTER, "present: (title, _detail, buttons) => Alert.alert(title, '', buttons),"]],
  ['regular: the prompt refused']);
await screenMutant('the presenter dropping the buttons of a message', SCREEN_FILE, [[PRESENTER, 'present: (title, detail) => Alert.alert(title, detail),']],
  ['records: the list cannot be read, Reset']);
// The paying account: one input with two values; each handed the other must show.
const PAYER = "payer: aaActive ? 'smart' : 'regular',";
await screenMutant('the regular account handed as the payer when the smart account pays', SCREEN_FILE, [[PAYER, "payer: 'regular',"]], [SMART_DONE]);
await screenMutant('the smart account handed as the payer when the regular account pays', SCREEN_FILE, [[PAYER, "payer: 'smart',"]], [REGULAR_DONE]);
await screenMutant('the payer read the other way round', SCREEN_FILE, [[PAYER, "payer: aaActive ? 'regular' : 'smart',"]], [SMART_DONE]);
// The key's id and the networks.
await screenMutant("the regular account's send signed under the active network instead of the id of the wallet's key",
  HOOK_FILE, [['{ plan, eoaQuote, quotedUrl, owner, preparedFrom: preparedFrom.current, caip2, keyChain: EVM_CHAIN_ID,', '{ plan, eoaQuote, quotedUrl, owner, preparedFrom: preparedFrom.current, caip2, keyChain: caip2,']], [REGULAR_DONE]);
await screenMutant("the approval signed under the active network instead of the id of the wallet's key",
  HOOK_FILE, [['{ plan, eoaQuote, quotedUrl, owner, preparedFrom: preparedFrom.current, keyChain: EVM_CHAIN_ID,', '{ plan, eoaQuote, quotedUrl, owner, preparedFrom: preparedFrom.current, keyChain: caip2,']], [APPROVE_DONE]);
await screenMutant("the smart-account operation signed under the active network instead of the id of the wallet's key",
  HOOK_FILE, [['preparedFrom: preparedFrom.current, caip2, keyChain: EVM_CHAIN_ID },', 'preparedFrom: preparedFrom.current, caip2, keyChain: caip2 },']], [SMART_DONE]);
await screenMutant("the mint signed under the destination network instead of the id of the wallet's key",
  HOOK_FILE, [['{ quote, record, from: fromAddress, keyChain: EVM_CHAIN_ID,', '{ quote, record, from: fromAddress, keyChain: record.destinationCaip2,']], [MINT_SWITCH]);
// The source and the destination, each handed where the other is expected.
await screenMutant('the quote asked with the destination as the source network and the source as the destination',
  HOOK_FILE, [['{ caip2, chosenDestination, payer, recipientKind, owner, bundle, symbol, amount, provider, sourceUrl },',
    "{ caip2: `eip155:${chosenDestination}`, chosenDestination: Number(caip2.split(':')[1]), payer, recipientKind, owner, bundle, symbol, amount, provider, sourceUrl },"]], [REGULAR_DONE]);
await screenMutant("the quote's readers built for the destination network instead of the source",
  HOOK_FILE, [['readersFor: (u) => bridgeReadersFor(evmChain.chainIdDecimal, u)', 'readersFor: (u) => bridgeReadersFor(String(chosenDestination), u)']], [GET_QUOTES]);
await screenMutant("the readers giving the active network's node to the other network and the default node to the active one",
  HOOK_FILE, [['String(chainId) === activeChainIdDecimal ? evmHttpTransport(sourceUrl)', 'String(chainId) !== activeChainIdDecimal ? evmHttpTransport(sourceUrl)']], [GET_QUOTES]);
await screenMutant('the network a transfer was sent on kept as its destination (the regular account)',
  HOOK_FILE, [['        setSentNetwork(caip2);\n        setResult(outcome.sent);', '        setSentNetwork(outcome.record.destinationCaip2);\n        setResult(outcome.sent);']], [REGULAR_DONE]);
await screenMutant('the network a transfer was sent on kept as its destination (the smart account)',
  HOOK_FILE, [['        setSentNetwork(caip2);\n        setAaResult(', '        setSentNetwork(outcome.record.destinationCaip2);\n        setAaResult(']], [SMART_DONE]);
await screenMutant("the mint panel taking the transfer's source network for its destination",
  SCREEN_FILE, [['const onDestination = activeCaip2 === record.destinationCaip2;', 'const onDestination = activeCaip2 === record.sourceCaip2;']], [MINT_AT_MOUNT]);
await screenMutant("the switch offered to the transfer's source network instead of its destination",
  SCREEN_FILE, [['const target = bridgeSwitchTarget(activeCaip2, record);', 'const target = bridgeSwitchTarget(activeCaip2, { destinationCaip2: record.sourceCaip2 });']], [MINT_SWITCH]);
await screenMutant("the mint prepared and signed for the transfer's sender instead of the account of the moment",
  SCREEN_FILE, [["{ kind: 'mint', record, fromAddress, symbol,", "{ kind: 'mint', record, fromAddress: record.sender, symbol,"]], [MINT_BY_OTHER]);
await screenMutant("the mint prepared and signed for the transfer's recipient instead of the account of the moment",
  SCREEN_FILE, [["{ kind: 'mint', record, fromAddress, symbol,", "{ kind: 'mint', record, fromAddress: record.recipient, symbol,"]], [MINT_BY_OTHER]);
await screenMutant("the delivery prepared and signed for the transfer's sender instead of the account of the moment",
  SCREEN_FILE, [["{ kind: 'retry', record, fromAddress, symbol,", "{ kind: 'retry', record, fromAddress: record.sender, symbol,"]], [RETRY_BY_OTHER]);
await screenMutant("the balance on the receiving network read for the transfer's recipient instead of the account that pays the mint",
  SCREEN_FILE, [['useMintBalance(onDestination, fromAddress, balanceUrl)', 'useMintBalance(onDestination, record.recipient, balanceUrl)']], [MINT_BY_OTHER]);
await screenMutant('the mint panel handed the delivery as its step',
  SCREEN_FILE, [["{ kind: 'mint', record, fromAddress, symbol,", "{ kind: 'retry', record, fromAddress, symbol,"]], [MINT_SWITCH]);
// The account a quote was prepared from.
await screenMutant('the account the regular quote was prepared from not kept',
  HOOK_FILE, [['        if (outcome.switched) setEndpoint(outcome.endpoint);\n        preparedFrom.current = owner;\n', '        if (outcome.switched) setEndpoint(outcome.endpoint);\n']], [REGULAR_DONE]);
await screenMutant('the account the smart-account quote was prepared from not kept',
  HOOK_FILE, [["      case 'aa-ready':\n        preparedFrom.current = owner;\n", "      case 'aa-ready':\n"]], [SMART_DONE]);
// Endpoints, messages and phases.
await screenMutant('the endpoint the failover moved to not kept as the wallet\'s',
  HOOK_FILE, [['        if (outcome.switched) setEndpoint(outcome.endpoint);\n', '']], ['regular: the failover moved the quote to another endpoint']);
await screenMutant('the endpoint the regular quote was prepared through not kept with it',
  HOOK_FILE, [['        setQuotedUrl(outcome.endpoint.url);\n', "        setQuotedUrl('');\n"]], [REGULAR_DONE]);
await screenMutant("the endpoint of the wallet read for another network than the wallet's key",
  HOOK_FILE, [['    const fresh = await getEndpoint(EVM_CHAIN_ID);', '    const fresh = await getEndpoint(caip2);']], [REGULAR_DONE]);
await screenMutant('an endpoint that serves another network accepted',
  HOOK_FILE, [["    if (fresh.network.chainId !== caip2) throw new Error('The network changed while this screen was open. Start again.');\n", '']],
  ['regular: the network changed behind the endpoint at the review']);
await screenMutant('the switch of network that fails said as nothing',
  HOOK_FILE, [["setTestNetwork(target).catch((e: unknown) => present(tx('The network was not changed'), errorText(e)));", 'setTestNetwork(target).catch(() => undefined);']],
  ['mint: the switch of network fails']);
await screenMutant('a message presented with another title (a refused approval)',
  HOOK_FILE, [["present(tx('Not approved'), outcome.message);", "present(tx('Not sent'), outcome.message);"]], ['approve: the prompt refused']);
await screenMutant('the smart account\'s review failure described as the regular account\'s',
  HOOK_FILE, [['const described = outcome.error instanceof BridgeRefusal || !aaType ? null :', 'const described = true ? null :']], ['smart: the quote fails with a smart-account reason']);
await screenMutant('a changed endpoint at the send not sent back to the form',
  HOOK_FILE, [["      case 'endpoint-changed':\n        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);\n        backToForm('Please review again.');\n        return;\n      case 'simulation-failed':\n        present(tx('Not sent'), t('staking.preflightFailed', { reason: outcome.reason }));\n        return;\n      case 'not-approved':\n        present(tx('Not sent'), outcome.message);",
    "      case 'endpoint-changed':\n        present(QUOTE_ENDPOINT_CHANGED_TITLE, outcome.message);\n        return;\n      case 'simulation-failed':\n        present(tx('Not sent'), t('staking.preflightFailed', { reason: outcome.reason }));\n        return;\n      case 'not-approved':\n        present(tx('Not sent'), outcome.message);"]],
  ['regular: the endpoint changed before the send']);
await screenMutant("the burn's notice not shown after the approval",
  HOOK_FILE, [["        setNotice('Approval confirmed. The burn was quoted after the approval; these are its final numbers.');\n", '']], [APPROVE_DONE]);
await screenMutant("the smart account's receipt not kept on the record",
  HOOK_FILE, [['      if (patch) updateBridgeTransfer(record.id, patch);\n', '      void patch;\n']], ['smart: the operation reverted on-chain']);
await screenMutant('a receipt found shown as none found in time',
  HOOK_FILE, [["? { ...prev, receiptState: 'found', success: summary.success,", "? { ...prev, receiptState: 'timeout', success: summary.success,"]], [SMART_DONE]);
// Slice 36-11b: the scenarios added for the mutants that no scenario reached before.
const TWO_OPERATIONS = 'smart: two operations, the first receipt arrives while the second is shown';
await screenMutant("the first operation's receipt shown on the second operation's result",
  HOOK_FILE, [["prev && prev.userOpHash === userOpHash ? { ...prev, receiptState: 'found'", "prev ? { ...prev, receiptState: 'found'"]], [TWO_OPERATIONS]);
// The readiness gate's refusal is its own sentence wherever the screen meets it.
const NOT_ALLOWED = " || name === 'FeatureNotAllowedError'";
for (const name of [
  'form: Get quotes, the feature is not allowed',
  'form: Get quotes from the smart account, the feature is not allowed',
  'regular: the feature is not allowed at the review',
  'smart: the feature is not allowed at the review',
  'mint: the feature is not allowed at the preparation',
]) {
  await screenMutant(`the readiness gate's refusal described as a failed send (${name})`, HOOK_FILE, [[NOT_ALLOWED, '']], [name]);
}
// The smart account's session follows the endpoint: when the endpoint moves, the session is made again for it.
const MOVED_SMART = 'smart: the endpoint moved after the session was made, then Get quotes, review and send';
const MOVED_USDC = 'approve: USDC to the smart account after the endpoint moved';
const AA_MEMO_DEPS = '  }, [active, url, aaConfig, accountIndex, ownerAddress, chainIdDecimal]);';
await screenMutant('the smart-account session not made again when the endpoint moves (the smart account pays)',
  SCREEN_FILE, [[AA_MEMO_DEPS, '  }, [active, aaConfig, accountIndex, ownerAddress, chainIdDecimal]);']], [MOVED_SMART]);
await screenMutant('the smart-account session not made again when the endpoint moves (the smart account receives USDC)',
  SCREEN_FILE, [[AA_MEMO_DEPS, '  }, [active, aaConfig, accountIndex, ownerAddress, chainIdDecimal]);']], [MOVED_USDC]);
await screenMutant("the smart-account session's endpoint not handed with it",
  SCREEN_FILE, [['      return { bundle, url, error: null };', '      return { bundle, url: null, error: null };']], [MOVED_SMART]);
{
  // The session's endpoint handed as the screen's own (`bundleUrl: url` for `bundleUrl: aa.url`) is an equivalent
  // mutant: useBridgeAaBundle builds the session from the screen's `url` in the same render and lists `url` among its
  // memo's inputs, so aa.url is the screen's url whenever aa.bundle is a session, and null only when aa.bundle is null;
  // bridge-flow.ts reads bundleUrl only after it has refused a missing session (reviewTransfer throws when the bundle
  // is missing, sendFromSmartAccount returns before reading it). No scenario can tell the two apart, and none should:
  // this line turns red if one day one can, so that the mutant is then planted as a catch. With that mutant in the
  // screen, the mutant above that hands no endpoint with the session survives (its line fails): the suite holds that
  // the screen hands the session's own endpoint, though no behaviour depends on which of the two equal values it is.
  const text = applyPairs(SCREEN_FILE, readApp(SCREEN_FILE), [['    bundleUrl: aa.url,', '    bundleUrl: url,']]);
  const names = [MOVED_SMART, MOVED_USDC, SMART_DONE, 'smart: the endpoint changed before the send', 'smart: the session is gone at the review'];
  const diffs = text.text === null ? [text.why] : await differing({ [SCREEN_FILE]: text.text }, names);
  check("the smart-account session's endpoint and the screen's are the same wherever a session exists (the mutant `bundleUrl: url` is equivalent)",
    diffs.length === 0, diffs[0]);
}
await screenMutant('Done keeping the amount typed', HOOK_FILE, [["    setAmountText('');\n", '']], [REGULAR_DONE]);
await screenMutant('the prepare of a destination step not shown as busy', HOOK_FILE, [['    setBusy(true);\n    const outcome = await prepareRecordStep(', '    const outcome = await prepareRecordStep(']], [MINT_AT_MOUNT]);
await screenMutant('Back on the mint panel keeping its quote', HOOK_FILE, [['  const back = () => {\n    setQuote(null);\n', '  const back = () => {\n']], [MINT_AT_MOUNT]);
await screenMutant('tracking read through the readers of no endpoint',
  HOOK_FILE, [['      const readers = bridgeReadersFor(chainIdDecimal, url);', '      const readers = bridgeReadersFor(chainIdDecimal, null);']], ['records: a transfer in flight at mount, tracked, then Check now']);
await screenMutant("\"Check now\" reading through the destination's readers instead of the active network's",
  HOOK_FILE, [['checkBridgeRecord(record, bridgeReadersFor(chainIdDecimal, url),', 'checkBridgeRecord(record, bridgeReadersFor(String(record.destinationCaip2.split(\':\')[1]), url),']], [SENT_NOW]);
await screenMutant("a phase of the flow's table changed: the regular account's signature shown on the confirm instead of the sending view",
  FLOW_FILE, [["  send: { signing: 'sending', sent: 'success', failed: 'confirm' },", "  send: { signing: 'confirm', sent: 'success', failed: 'confirm' },"]], [REGULAR_DONE]);
await screenMutant("a phase of the flow's table changed: an approval needed opens the transfer's confirm",
  FLOW_FILE, [["review: { preparing: 'preparing', 'aa-ready': 'aa-confirm', approve: 'approve', main: 'confirm' },", "review: { preparing: 'preparing', 'aa-ready': 'aa-confirm', approve: 'confirm', main: 'confirm' },"]], [APPROVE_DONE]);
// The review object: what a confirm shows comes from the one object the hook hands over.
const REVIEW = 'const review = { plan, eoaQuote, aaQuote, quotedUrl, notice, approveTxid };';
for (const [what, to, name] of [
  ['the plan being confirmed', 'const review = { plan: null, eoaQuote, aaQuote, quotedUrl, notice, approveTxid };', 'regular: Back'],
  ["the regular account's quote", 'const review = { plan, eoaQuote: null, aaQuote, quotedUrl, notice, approveTxid };', 'regular: Back'],
  ["the smart account's quote", 'const review = { plan, eoaQuote, aaQuote: null, quotedUrl, notice, approveTxid };', 'smart: Back'],
  ['the endpoint the quote was prepared through', 'const review = { plan, eoaQuote, aaQuote, quotedUrl: null, notice, approveTxid };', REGULAR_DONE],
  ['the notice over the burn', 'const review = { plan, eoaQuote, aaQuote, quotedUrl, notice: null, approveTxid };', APPROVE_DONE],
  ["the approval's transaction", 'const review = { plan, eoaQuote, aaQuote, quotedUrl, notice, approveTxid: null };', APPROVE_DONE],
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
    ["import { useEffect, useRef, useState } from 'react';", "import { useEffect, useRef, useState } from 'react';\nimport { Alert } from 'react-native';"],
    ["        present(tx('Not approved'), outcome.message);", "        Alert.alert(tx('Not approved'), outcome.message);"],
  ]);
  const found = bypass.text === null ? [bypass.why] : await presenterProblems({ [SCREEN_FILE]: marked.text, [HOOK_FILE]: bypass.text });
  check('MUTANT (the hook presenting a message itself, past the presenter) is caught', bypass.text !== null && found.length > 0 && !found.some((f) => f.endsWith('did not run')), found[0] ?? 'every alert went through the presenter');
  // The view reads what a confirm shows from the one object.
  const screen = readApp(SCREEN_FILE);
  const hook = readApp(HOOK_FILE);
  check('the screen takes what a confirm shows from the one object the hook hands over (flow.review), and the hook hands those values over nowhere else',
    screen.includes('const { plan, eoaQuote, aaQuote, quotedUrl, notice, approveTxid } = flow.review;') &&
      !/\b(?:plan|eoaQuote|aaQuote|quotedUrl|notice|approveTxid),\n/.test(hook.slice(hook.indexOf('  return {\n    phase,'), hook.indexOf('export type BridgeFlowState'))));
}

// ---------------------------------------------------------------------------
// 3. Each step of bridge-flow.ts with recording fakes
// ---------------------------------------------------------------------------

console.log('\ncheck-bridge-flow: 3. each step of bridge-flow.ts with recording fakes; mutants of bridge-flow.ts');

// Distinct values for every argument a step could pass in place of another. The networks: the source (the active
// one), the destination, a third, and the id the wallet's EVM key is kept under. The accounts: the regular account of
// the moment, the account a quote was prepared from, the smart account, the recipient of a plan, and a stored
// record's sender and recipient. The contracts: USDC and the spender of its approval. The endpoints: the one a quote
// was prepared through, the wallet's of now, the one a failover moves to, a smart-account session's and the screen's.
const SOURCE = 'eip155:11155111';
const DESTINATION_ID = 421614;
const DESTINATION = 'eip155:421614';
const KEY_CHAIN = 'eip155:1';
const OWNER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const PREPARED_FROM = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
const SMART = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const RECIPIENT = '0xBfC91D59fdAA134A4ED45f7B584cAf96D7792Eff';
const RECORD_SENDER = '0xdD2FD4581271e230360230F9337D5c0430Bf44C0';
const RECORD_RECIPIENT = '0x2546BcD3c84621e976D8185a91A922aE77ECEc30';
const USDC = '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d';
const SPENDER = '0x8d09a4502Cc8Cf1547aD300E066060D043f6982D';
const QUOTED_URL = 'https://quoted.example/rpc';
const NODE_URL = 'https://node.example/rpc';
const FAILOVER_URL = 'https://failover.example/rpc';
const SESSION_URL = 'https://session.example/rpc';
const SCREEN_URL = 'https://screen.example/rpc';
const STEP_URL = 'https://step.example/rpc';
const EXPLORER = 'https://explorer.example/tx/';
const SENT_AT = 1_794_990_000_000;
const NOW_MS = 1_795_000_000_000;
const APPROVAL = Object.freeze({ token: USDC, spender: SPENDER, amount: 1_500_000n });
const PLAN = Object.freeze({ sourceCaip2: SOURCE, destinationCaip2: DESTINATION, sender: PREPARED_FROM, recipient: RECIPIENT, approval: null, providerId: 'layerzero' });
const USDC_PLAN = Object.freeze({ ...PLAN, approval: APPROVAL, providerId: 'cctp' });
const REC = Object.freeze({ id: 'transfer-1', sourceCaip2: SOURCE, destinationCaip2: DESTINATION, sender: RECORD_SENDER, recipient: RECORD_RECIPIENT, retryTxHash: null });
const EOA_QUOTE = Object.freeze({ simulation: Object.freeze({ ok: true }), fee: 21n, to: SPENDER });
const BURN_QUOTE = Object.freeze({ simulation: Object.freeze({ ok: true }), fee: 34n, to: SPENDER, burn: true });
const FAILED_QUOTE = Object.freeze({ simulation: Object.freeze({ ok: false, reason: 'execution reverted: 51' }), fee: 21n, to: SPENDER });
const AA_QUOTE = Object.freeze({ prepared: 'aa', sender: SMART, accountType: 'kernel-v3.3', deployed: true });
const SIGNER = Object.freeze({ address: PREPARED_FROM });
const BUNDLE = Object.freeze({ bundler: '#bundler', node: '#bundleNode' });
const START_EP = Object.freeze({ url: NODE_URL, network: { chainId: SOURCE } });
const FAILOVER_EP = Object.freeze({ url: FAILOVER_URL, network: { chainId: SOURCE } });
const REFUSED = { ok: false, message: 'Authentication failed.' };
const SIGN_NAMES = ['signWith', 'sendEvm', 'sendAa', 'broadcastStamped'];
const PROMPT_NAMES = ['spendingGateForQuote', 'requireLocalAuth'];

/**
 * A recording run of one step: every effect records [name, ...arguments] in
 * `log` and answers from `answers` (a value, an Error to throw, or a function
 * of the arguments); progress records ['progress:<kind>'] and the pre-prompt
 * guard's step ['step:<stage>']. callWithFailover hands its function the
 * endpoint `answers.failoverTo` names (else the one it is given) and says
 * whether it moved; the quote deadline and the stamp of the sent time pass
 * what they are given through (the stamp adds SENT_AT); the signature calls
 * what it is handed with the signer.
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
    // Following a transfer.
    trackBridgeTransfer: fx('trackBridgeTransfer', { state: 'in-flight' }),
    updateBridgeTransfer: syncFx('updateBridgeTransfer', undefined),
    trackedPatch: syncFx('trackedPatch', (record, status, now) => ({ status, checkedAt: now, from: record.id })),
    bridgeCheckErrorText: syncFx('bridgeCheckErrorText', (e) => `text of ${e.message}`),
    now: () => NOW_MS,
    waitForAaReceipt: fx('waitForAaReceipt', { summary: { success: true, txHash: '0xbundle' } }),
    resetBridgeTransfers: fx('resetBridgeTransfers', undefined),
    loadBridgeTransfers: fx('loadBridgeTransfers', { readOnly: false }),
    // Quoting.
    resolveAaSender: fx('resolveAaSender', SMART),
    quoteBridge: fx('quoteBridge', PLAN),
    readersFor: syncFx('readersFor', (url) => `#readers:${url}`),
    refusal: (message) => Object.assign(new Error(message), { name: 'BridgeRefusal' }),
    currentEndpoint: fx('currentEndpoint', START_EP),
    callWithFailover: async (start, fn) => {
      log.push(['callWithFailover', start]);
      const ep = answers.failoverTo ?? start;
      return { value: await fn(ep), endpoint: ep, switched: ep !== start };
    },
    withBridgeQuoteDeadline: async (p) => {
      log.push(['withBridgeQuoteDeadline']);
      return p;
    },
    bridgeConfirmModel: syncFx('bridgeConfirmModel', { feeLines: [{ value: '0.01 ETH' }, { value: '0.02 ETH' }], arrives: 'In about a minute' }),
    describeError: syncFx('describeError', (e) => `described: ${e.message}`),
    transportFor: syncFx('transportFor', (url) => `#node:${url}`),
    bridgeNeedsApproval: fx('bridgeNeedsApproval', true),
    prepareBridgeApprove: fx('prepareBridgeApprove', EOA_QUOTE),
    prepareBridgeSend: fx('prepareBridgeSend', BURN_QUOTE),
    prepareBridgeAa: fx('prepareBridgeAa', AA_QUOTE),
    // Sending.
    endpointProblem: fx('endpointProblem', null),
    spendingGateForQuote: fx('spendingGateForQuote', true),
    promptTitle: syncFx('promptTitle', (plan) => `The prompt for ${plan.providerId}`),
    requireLocalAuth: fx('requireLocalAuth', { ok: true, gated: true }),
    signWith: async (chainId, expectAddress, withSigner) => {
      log.push(['signWith', chainId, expectAddress]);
      if (answers.signWith instanceof Error) throw answers.signWith;
      return withSigner(SIGNER);
    },
    sendEvm: fx('sendEvm', { txid: '0xsent', explorerUrl: null }),
    waitForAllowance: fx('waitForAllowance', true),
    broadcastStamped: async (send) => {
      log.push(['broadcastStamped']);
      const value = await send();
      return { value, sentAt: SENT_AT };
    },
    recordBridgeTransfer: syncFx('recordBridgeTransfer', (plan, sent) => ({ id: 'recorded-1', plan, ...sent })),
    checkAaQuoteBeforeApproval: fx('checkAaQuoteBeforeApproval', undefined),
    afterDeviceApproval: fx('afterDeviceApproval', undefined),
    sendAa: fx('sendAa', { userOpHash: '0xop' }),
    // The destination step.
    prepareBridgeMint: fx('prepareBridgeMint', EOA_QUOTE),
    prepareBridgeRetry: fx('prepareBridgeRetry', BURN_QUOTE),
  };
  const progress = (p) => log.push([`progress:${p.kind}`, ...(p.txid ? [p.txid] : [])]);
  const step = (stage) => log.push([`step:${stage}`]);
  const names = () => log.map((e) => e[0]);
  const call = (name) => log.find((e) => e[0] === name);
  const calls = (name) => log.filter((e) => e[0] === name);
  return { log, effects, progress, step, names, call, calls };
}

const quoteFn = (f) => async (amount, provider, url) => {
  f.log.push(['quote', amount, provider, url]);
  if (f.quoteFails) throw f.quoteFails;
  return f.plan ?? PLAN;
};
const QUOTE_INPUT = Object.freeze({
  caip2: SOURCE, chosenDestination: DESTINATION_ID, payer: 'regular', recipientKind: 'regular', owner: OWNER, bundle: BUNDLE, symbol: 'ETH',
  amount: 200_000_000_000_000n, provider: 'layerzero', sourceUrl: QUOTED_URL,
});
const SEND_INPUT = Object.freeze({ plan: PLAN, eoaQuote: EOA_QUOTE, quotedUrl: QUOTED_URL, owner: OWNER, preparedFrom: PREPARED_FROM, caip2: SOURCE, keyChain: KEY_CHAIN, explorerTxBase: EXPLORER });
const APPROVE_INPUT = Object.freeze({ plan: USDC_PLAN, eoaQuote: EOA_QUOTE, quotedUrl: QUOTED_URL, owner: OWNER, preparedFrom: PREPARED_FROM, keyChain: KEY_CHAIN, explorerTxBase: EXPLORER });
const SMART_INPUT = Object.freeze({ plan: PLAN, aaQuote: AA_QUOTE, bundle: BUNDLE, bundleUrl: SESSION_URL, url: SCREEN_URL, owner: OWNER, preparedFrom: PREPARED_FROM, caip2: SOURCE, keyChain: KEY_CHAIN });
const RECORD_STEP_INPUT = Object.freeze({ quote: Object.freeze({ q: EOA_QUOTE, url: STEP_URL }), record: REC, from: OWNER, keyChain: KEY_CHAIN, explorerTxBase: EXPLORER, title: 'Mint the bridged USDC' });
const none = (f, list) => list.every((n) => !f.names().includes(n));
const flowsTo = (f, list) => json(f.names()) === json(list);

/** The rows of section 3 for a module with bridge-flow.ts's exports, as [name, ok, detail]. */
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

  // Following a stored transfer.
  await run('track', async () => {
    let f = fakes({});
    const inFlight = new Set();
    const busy = [];
    await flow.checkBridgeRecord(REC, '#readers', inFlight, (id, on) => busy.push([id, on]), f.effects);
    row("tracking: the record asked about through the readers handed in, and the answer kept on that record with the time of now, the record marked busy while it is asked",
      flowsTo(f, ['trackBridgeTransfer', 'trackedPatch', 'updateBridgeTransfer']) && f.call('trackBridgeTransfer')?.[1] === REC && f.call('trackBridgeTransfer')?.[2] === '#readers' &&
        f.call('trackedPatch')?.[1] === REC && jsonBig(f.call('trackedPatch')?.[2]) === jsonBig({ state: 'in-flight' }) && f.call('trackedPatch')?.[3] === NOW_MS &&
        f.call('updateBridgeTransfer')?.[1] === REC.id && jsonBig(f.call('updateBridgeTransfer')?.[2]) === jsonBig({ status: { state: 'in-flight' }, checkedAt: NOW_MS, from: REC.id }) &&
        json(busy) === json([[REC.id, true], [REC.id, false]]) && inFlight.size === 0,
      jsonBig([f.log, busy]));
    f = fakes({ trackBridgeTransfer: new Error('node down') });
    await flow.checkBridgeRecord(REC, '#readers', inFlight, () => undefined, f.effects);
    row('tracking: a failed read keeps its sentence and the time on the record, and nothing else',
      flowsTo(f, ['trackBridgeTransfer', 'bridgeCheckErrorText', 'updateBridgeTransfer']) && jsonBig(f.call('updateBridgeTransfer')?.[2]) === jsonBig({ checkedAt: NOW_MS, checkError: 'text of node down' }) && inFlight.size === 0,
      jsonBig(f.log));
    f = fakes({});
    const held = new Set([REC.id]);
    await flow.checkBridgeRecord(REC, '#readers', held, () => busy.push('again'), f.effects);
    row('tracking: a transfer already being checked is not asked about again', f.log.length === 0 && held.has(REC.id), jsonBig(f.log));
    row("a smart-account receipt: a reverted operation is the transfer failed, with its bundle transaction, the time and the record's sentence",
      jsonBig(flow.receiptPatch({ success: false, txHash: '0xbundle' }, NOW_MS, 'Reverted.')) === jsonBig({ sourceTxHash: '0xbundle', checkedAt: NOW_MS, status: { state: 'failed', detail: 'Reverted.' } }),
      jsonBig(flow.receiptPatch({ success: false, txHash: '0xbundle' }, NOW_MS, 'Reverted.')));
    row('a smart-account receipt: an included operation gives the record its bundle transaction, and one with no transaction changes nothing',
      jsonBig(flow.receiptPatch({ success: true, txHash: '0xbundle' }, NOW_MS, 'x')) === jsonBig({ sourceTxHash: '0xbundle' }) &&
        flow.receiptPatch({ success: true, txHash: null }, NOW_MS, 'x') === null && flow.receiptPatch({ success: null, txHash: null }, NOW_MS, 'x') === null,
      jsonBig(flow.receiptPatch({ success: true, txHash: null }, NOW_MS, 'x')));
    f = fakes({});
    let out = await flow.waitForOperation({ bundle: BUNDLE, userOpHash: '0xop' }, f.effects);
    row("a smart-account receipt: waited for through the operation's session, two minutes, every three seconds",
      out.kind === 'found' && out.summary.txHash === '0xbundle' && f.call('waitForAaReceipt')?.[1] === BUNDLE && f.call('waitForAaReceipt')?.[2] === '0xop' &&
        jsonBig(f.call('waitForAaReceipt')?.[3]) === jsonBig({ timeoutMs: 120_000, pollMs: 3_000 }),
      jsonBig(f.call('waitForAaReceipt')));
    f = fakes({ waitForAaReceipt: new Error('no receipt') });
    out = await flow.waitForOperation({ bundle: BUNDLE, userOpHash: '0xop' }, f.effects);
    row('a smart-account receipt: none in time is a timeout', out.kind === 'timeout', jsonBig(out));
    f = fakes({ loadBridgeTransfers: { readOnly: false } });
    const writable = await flow.resetTransfers(f.effects);
    f = fakes({ resetBridgeTransfers: new Error('storage full') });
    const failedReset = await flow.resetTransfers(f.effects);
    const g = fakes({ loadBridgeTransfers: { readOnly: true } });
    const stillReadOnly = await flow.resetTransfers(g.effects);
    row('reset: the list forgotten, then read again; it is writable only when the new read says so, and read-only when either fails',
      writable === false && failedReset === true && none(f, ['loadBridgeTransfers']) && stillReadOnly === true && flowsTo(g, ['resetBridgeTransfers', 'loadBridgeTransfers']),
      jsonBig([writable, failedReset, stillReadOnly]));
  });

  // Quoting.
  await run('quote', async () => {
    let f = fakes({});
    await flow.quotePlan(QUOTE_INPUT, f.effects);
    let q = f.call('quoteBridge')?.[1];
    row('quote (regular account): asked of the source network for the destination chosen, from the regular account to itself, with the readers of the endpoint handed in; no smart account read',
      flowsTo(f, ['readersFor', 'quoteBridge']) && q?.caip2 === SOURCE && q?.destinationChainId === DESTINATION_ID && q?.sender === OWNER && q?.senderKind === 'regular' &&
        q?.recipient === OWNER && q?.recipientKind === 'regular' && q?.providerId === 'layerzero' && q?.amount === 200_000_000_000_000n && q?.nativeSymbol === 'ETH' &&
        q?.readers === `#readers:${QUOTED_URL}` && f.call('readersFor')?.[1] === QUOTED_URL,
      jsonBig(q));
    f = fakes({});
    await flow.quotePlan({ ...QUOTE_INPUT, payer: 'smart' }, f.effects);
    q = f.call('quoteBridge')?.[1];
    row("quote (smart account): the smart account read for the regular account through the session, and the quote asked of the source network from the smart account to the regular account",
      f.call('resolveAaSender')?.[1] === BUNDLE && f.call('resolveAaSender')?.[2] === OWNER && q?.caip2 === SOURCE && q?.destinationChainId === DESTINATION_ID &&
        q?.sender === SMART && q?.senderKind === 'smart-account' && q?.recipient === OWNER && q?.recipientKind === 'regular' && q?.readers === `#readers:${QUOTED_URL}`,
      jsonBig([f.call('resolveAaSender'), q]));
    f = fakes({});
    await flow.quotePlan({ ...QUOTE_INPUT, recipientKind: 'smart-account' }, f.effects);
    q = f.call('quoteBridge')?.[1];
    row('quote (regular account, USDC to the smart account): sent by the regular account, received by the smart account',
      q?.sender === OWNER && q?.senderKind === 'regular' && q?.recipient === SMART && q?.recipientKind === 'smart-account', jsonBig(q));
    f = fakes({});
    let thrown = await flow.quotePlan({ ...QUOTE_INPUT, chosenDestination: null }, f.effects).then(() => null, (e) => e);
    row('quote: no destination chosen is refused with its sentence, and nothing is asked', thrown?.name === 'BridgeRefusal' && thrown.message === 'Choose the network to send to.' && f.log.length === 0, jsonBig(f.log));
    f = fakes({});
    thrown = await flow.quotePlan({ ...QUOTE_INPUT, recipientKind: 'smart-account', bundle: null }, f.effects).then(() => null, (e) => e);
    row('quote: USDC to a smart account that cannot be read is refused, and nothing is quoted',
      thrown?.name === 'BridgeRefusal' && /smart account could not be read/.test(thrown.message) && none(f, ['quoteBridge']), jsonBig(f.log));
    f = fakes({});
    await flow.quotePlan({ ...QUOTE_INPUT, payer: 'smart', bundle: null }, f.effects);
    q = f.call('quoteBridge')?.[1];
    row('quote: the smart account chosen with no session quotes the regular account (as the screen did)', q?.sender === OWNER && q?.senderKind === 'regular' && none(f, ['resolveAaSender']), jsonBig(q));

    f = fakes({});
    let out = await flow.quoteRows({ rowIds: ['layerzero', 'cctp'], quote: quoteFn(f), amount: 7n }, f.effects);
    row("Get quotes: the endpoint of now read once, then every row quoted through it (or the endpoint the failover moves to), bounded by the deadline, each row its fees and its time",
      out.kind === 'quoted' && json(out.byProvider) === json({ layerzero: { fee: '0.01 ETH + 0.02 ETH', arrives: 'In about a minute.' }, cctp: { fee: '0.01 ETH + 0.02 ETH', arrives: 'In about a minute.' } }) &&
        flowsTo(f, ['currentEndpoint', 'callWithFailover', 'quote', 'withBridgeQuoteDeadline', 'bridgeConfirmModel', 'callWithFailover', 'quote', 'withBridgeQuoteDeadline', 'bridgeConfirmModel']) &&
        f.calls('callWithFailover').every((c) => c[1] === START_EP) && json(f.calls('quote').map((c) => [String(c[1]), c[2], c[3]])) === json([['7', 'layerzero', NODE_URL], ['7', 'cctp', NODE_URL]]),
      jsonBig(f.log));
    f = fakes({ failoverTo: FAILOVER_EP });
    await flow.quoteRows({ rowIds: ['layerzero'], quote: quoteFn(f), amount: 7n }, f.effects);
    row('Get quotes: a row the failover moves is quoted through the endpoint it moved to', f.call('quote')?.[3] === FAILOVER_URL, jsonBig(f.call('quote')));
    f = fakes({});
    f.quoteFails = new Error('no route');
    out = await flow.quoteRows({ rowIds: ['layerzero', 'cctp'], quote: quoteFn(f), amount: 7n }, f.effects);
    row("Get quotes: a row that fails keeps its error's sentence as its warning, and the other rows are still quoted",
      out.kind === 'quoted' && out.byProvider.layerzero === 'described: no route' && out.byProvider.cctp === 'described: no route' && f.calls('quote').length === 2, jsonBig(out));
    f = fakes({ currentEndpoint: new Error('no endpoint') });
    out = await flow.quoteRows({ rowIds: ['layerzero'], quote: quoteFn(f), amount: 7n }, f.effects);
    row('Get quotes: no endpoint is a failure, and nothing is quoted', out.kind === 'failed' && out.error.message === 'no endpoint' && none(f, ['quote']), jsonBig(f.names()));
  });

  // Review.
  await run('review', async () => {
    const REVIEW_INPUT = { payer: 'regular', amount: 9n, provider: 'cctp', owner: OWNER, bundle: BUNDLE, bundleUrl: SESSION_URL };
    let f = fakes({ failoverTo: FAILOVER_EP });
    f.plan = USDC_PLAN;
    let out = await flow.reviewTransfer({ ...REVIEW_INPUT, quote: quoteFn(f) }, f.effects);
    row("review (regular account, USDC): the endpoint of now, or the one the failover moves to; the plan quoted through it; the approval's need read through it; the exact approval prepared for the regular account through it; bounded by the deadline",
      out.kind === 'eoa-ready' && out.step === 'approve' && out.quote === EOA_QUOTE && out.plan === USDC_PLAN && out.endpoint === FAILOVER_EP && out.switched === true &&
        flowsTo(f, ['currentEndpoint', 'callWithFailover', 'quote', 'withBridgeQuoteDeadline', 'transportFor', 'bridgeNeedsApproval', 'prepareBridgeApprove']) && f.call('callWithFailover')?.[1] === START_EP &&
        f.call('quote')?.[3] === FAILOVER_URL && f.call('transportFor')?.[1] === FAILOVER_URL && f.call('bridgeNeedsApproval')?.[1] === `#node:${FAILOVER_URL}` && f.call('bridgeNeedsApproval')?.[2] === USDC_PLAN &&
        f.call('prepareBridgeApprove')?.[1] === FAILOVER_URL && f.call('prepareBridgeApprove')?.[2] === OWNER && f.call('prepareBridgeApprove')?.[3] === USDC_PLAN,
      jsonBig(f.log));
    f = fakes({ bridgeNeedsApproval: false });
    f.plan = USDC_PLAN;
    out = await flow.reviewTransfer({ ...REVIEW_INPUT, quote: quoteFn(f) }, f.effects);
    row('review (regular account, USDC): an approval already in place: the burn prepared at once for the regular account',
      out.kind === 'eoa-ready' && out.step === 'main' && out.quote === BURN_QUOTE && f.call('prepareBridgeSend')?.[1] === NODE_URL && f.call('prepareBridgeSend')?.[2] === OWNER && none(f, ['prepareBridgeApprove']),
      jsonBig(f.log));
    f = fakes({ failoverTo: FAILOVER_EP });
    out = await flow.reviewTransfer({ ...REVIEW_INPUT, quote: quoteFn(f) }, f.effects);
    row('review (regular account, test ETH): no approval asked about; the transfer prepared through the endpoint the failover moved to, which is handed back as moved',
      out.kind === 'eoa-ready' && out.step === 'main' && out.endpoint === FAILOVER_EP && out.switched === true && none(f, ['bridgeNeedsApproval', 'prepareBridgeApprove']) &&
        f.call('quote')?.[3] === FAILOVER_URL && f.call('prepareBridgeSend')?.[1] === FAILOVER_URL && f.call('prepareBridgeSend')?.[2] === OWNER && f.call('prepareBridgeSend')?.[3] === PLAN,
      jsonBig(f.log));
    f = fakes({});
    out = await flow.reviewTransfer({ ...REVIEW_INPUT, payer: 'smart', quote: quoteFn(f) }, f.effects);
    row("review (smart account): the plan quoted through the session's node, then one operation prepared for the regular account's smart account in that session, bounded by the deadline; nothing of the regular account",
      out.kind === 'aa-ready' && out.plan === PLAN && out.quote === AA_QUOTE && out.url === SESSION_URL &&
        flowsTo(f, ['quote', 'withBridgeQuoteDeadline', 'prepareBridgeAa']) && f.call('quote')?.[3] === SESSION_URL &&
        f.call('prepareBridgeAa')?.[1] === BUNDLE && f.call('prepareBridgeAa')?.[2] === OWNER && f.call('prepareBridgeAa')?.[3] === PLAN,
      jsonBig(f.log));
    f = fakes({});
    out = await flow.reviewTransfer({ ...REVIEW_INPUT, payer: 'smart', bundle: null, quote: quoteFn(f) }, f.effects);
    row('review (smart account): no session is a failure with its sentence, and nothing is quoted',
      out.kind === 'failed' && out.error.message === 'The smart-account session expired; go back and try again.' && f.log.length === 0, jsonBig(f.log));
    f = fakes({ prepareBridgeSend: new Error('pre-flight failed') });
    out = await flow.reviewTransfer({ ...REVIEW_INPUT, quote: quoteFn(f) }, f.effects);
    row('review (regular account): a failed preparation is a failure', out.kind === 'failed' && out.error.message === 'pre-flight failed', jsonBig(out));
  });

  // The regular account's approval.
  await run('approve', async () => {
    let f = fakes({});
    let out = await flow.approveFromAccount(APPROVE_INPUT, f.effects, f.progress);
    row('approve: the endpoint check, the device prompt (no spending limits: the approval moves nothing), the signature and the send, then the wait for the allowance, then the burn quoted',
      out.kind === 'burn-quoted' && out.burn === BURN_QUOTE &&
        flowsTo(f, ['endpointProblem', 'promptTitle', 'requireLocalAuth', 'progress:signing', 'signWith', 'sendEvm', 'progress:approval-sent', 'waitForAllowance', 'prepareBridgeSend']),
      jsonBig(f.names()));
    row("approve: signed for the account the quote was prepared from under the id of the wallet's key; sent through the endpoint of the quote; the prompt titled for the plan",
      f.call('signWith')?.[1] === KEY_CHAIN && f.call('signWith')?.[2] === PREPARED_FROM && f.call('endpointProblem')?.[1] === QUOTED_URL &&
        f.call('sendEvm')?.[1] === QUOTED_URL && f.call('sendEvm')?.[2] === SIGNER && f.call('sendEvm')?.[3] === EOA_QUOTE && f.call('sendEvm')?.[4] === EXPLORER &&
        f.call('promptTitle')?.[1] === USDC_PLAN && f.call('requireLocalAuth')?.[1] === 'The prompt for cctp' && f.call('progress:approval-sent')?.[1] === '0xsent',
      jsonBig([f.call('signWith'), f.call('sendEvm')?.slice(0, 2)]));
    row("approve: the allowance waited for through the endpoint of the quote, of USDC, held by the regular account of the moment for the spender, of the exact amount; the burn quoted there for the regular account of the moment",
      f.call('waitForAllowance')?.[1] === QUOTED_URL && f.call('waitForAllowance')?.[2] === USDC && f.call('waitForAllowance')?.[3] === OWNER && f.call('waitForAllowance')?.[4] === SPENDER &&
        f.call('waitForAllowance')?.[5] === 1_500_000n && f.call('prepareBridgeSend')?.[1] === QUOTED_URL && f.call('prepareBridgeSend')?.[2] === OWNER && f.call('prepareBridgeSend')?.[3] === USDC_PLAN,
      jsonBig([f.call('waitForAllowance'), f.call('prepareBridgeSend')]));
    f = fakes({});
    out = await flow.approveFromAccount({ ...APPROVE_INPUT, plan: PLAN }, f.effects, f.progress);
    row('approve: a plan with no approval does nothing', out.kind === 'nothing' && f.log.length === 0, jsonBig(f.log));
    f = fakes({});
    out = await flow.approveFromAccount({ ...APPROVE_INPUT, quotedUrl: null }, f.effects, f.progress);
    row('approve: no endpoint kept with the quote does nothing', out.kind === 'nothing' && f.log.length === 0, jsonBig(f.log));
    f = fakes({ endpointProblem: 'The endpoint changed.' });
    out = await flow.approveFromAccount(APPROVE_INPUT, f.effects, f.progress);
    row('approve: the endpoint changed: nothing prompted, signed or sent', out.kind === 'endpoint-changed' && out.message === 'The endpoint changed.' && flowsTo(f, ['endpointProblem']), jsonBig(f.names()));
    f = fakes({});
    out = await flow.approveFromAccount({ ...APPROVE_INPUT, eoaQuote: FAILED_QUOTE }, f.effects, f.progress);
    row('approve: a failed pre-flight simulation, after the endpoint check: nothing prompted, signed or sent',
      out.kind === 'simulation-failed' && out.reason === 'execution reverted: 51' && flowsTo(f, ['endpointProblem']), jsonBig(f.names()));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.approveFromAccount(APPROVE_INPUT, f.effects, f.progress);
    row('approve: the prompt refused: nothing signed or sent', out.kind === 'not-approved' && out.message === REFUSED.message && none(f, ['progress:signing', ...SIGN_NAMES]), jsonBig(f.names()));
    f = fakes({ waitForAllowance: false });
    out = await flow.approveFromAccount(APPROVE_INPUT, f.effects, f.progress);
    row('approve: an allowance not seen in time: not confirmed, with the approval\'s transaction, and no burn quoted',
      out.kind === 'not-confirmed' && out.txid === '0xsent' && none(f, ['prepareBridgeSend']), jsonBig([out, f.names()]));
    f = fakes({ signWith: new Error('key unavailable') });
    out = await flow.approveFromAccount(APPROVE_INPUT, f.effects, f.progress);
    row('approve: a failed signature is a failure: nothing sent or waited for', out.kind === 'failed' && none(f, ['sendEvm', 'waitForAllowance', 'prepareBridgeSend']), jsonBig(f.names()));
    f = fakes({ requireLocalAuth: new Error('prompt unavailable') });
    thrownCheck(row, 'approve: a device prompt that throws rejects the step, nothing signed (the record holds the old handler doing the same)',
      await flow.approveFromAccount(APPROVE_INPUT, f.effects, f.progress).then(() => null, (e) => e), f);
  });

  // The regular account's transfer.
  await run('send', async () => {
    let f = fakes({});
    let out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: the endpoint check, the spending limits, the device prompt, then the signature and the stamped send; the transfer recorded at once',
      out.kind === 'sent' && out.sent?.txid === '0xsent' && out.record?.id === 'recorded-1' &&
        flowsTo(f, ['endpointProblem', 'spendingGateForQuote', 'promptTitle', 'requireLocalAuth', 'progress:signing', 'signWith', 'broadcastStamped', 'sendEvm', 'recordBridgeTransfer']),
      jsonBig(f.names()));
    row("send: signed for the account the quote was prepared from under the id of the wallet's key; sent through the endpoint of the quote; recorded with its transaction, no operation, and the time the broadcast returned",
      f.call('signWith')?.[1] === KEY_CHAIN && f.call('signWith')?.[2] === PREPARED_FROM && f.call('endpointProblem')?.[1] === QUOTED_URL &&
        f.call('sendEvm')?.[1] === QUOTED_URL && f.call('sendEvm')?.[2] === SIGNER && f.call('sendEvm')?.[3] === EOA_QUOTE && f.call('sendEvm')?.[4] === EXPLORER &&
        f.call('recordBridgeTransfer')?.[1] === PLAN && jsonBig(f.call('recordBridgeTransfer')?.[2]) === jsonBig({ sourceTxHash: '0xsent', userOpHash: null, sentAt: SENT_AT }),
      jsonBig([f.call('signWith'), f.call('recordBridgeTransfer')?.[2]]));
    const gate = f.call('spendingGateForQuote')?.[1];
    row('send: the spending limits are asked about the quote on the source network, for the regular account of the moment as owner and the account the quote was prepared from as sender, through the endpoint of the quote',
      gate?.chain === SOURCE && gate?.owner === OWNER && gate?.from === PREPARED_FROM && gate?.quote === EOA_QUOTE && gate?.url === QUOTED_URL, jsonBig(gate));
    f = fakes({});
    await flow.sendFromAccount({ ...SEND_INPUT, preparedFrom: null }, f.effects, f.progress);
    row('send: with no account kept for the quote, the spending limits take the owner as sender and the signature is asked for no account (refused by the wallet)',
      f.call('spendingGateForQuote')?.[1]?.from === OWNER && f.call('signWith')?.[2] === '', jsonBig([f.call('spendingGateForQuote')?.[1]?.from, f.call('signWith')]));
    f = fakes({});
    out = await flow.sendFromAccount({ ...SEND_INPUT, plan: null }, f.effects, f.progress);
    row('send: no plan does nothing', out.kind === 'nothing' && f.log.length === 0, jsonBig(f.log));
    f = fakes({ endpointProblem: 'The endpoint changed.' });
    out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: the endpoint changed: no spending check, nothing prompted, signed or sent', out.kind === 'endpoint-changed' && flowsTo(f, ['endpointProblem']), jsonBig(f.names()));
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
    f = fakes({ signWith: new Error('key unavailable') });
    out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: a failed signature is a failure: nothing sent or recorded', out.kind === 'failed' && none(f, ['sendEvm', 'recordBridgeTransfer']), jsonBig(f.names()));
    f = fakes({ sendEvm: new Error('rejected') });
    out = await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress);
    row('send: a failed send is a failure: nothing recorded', out.kind === 'failed' && out.error.message === 'rejected' && none(f, ['recordBridgeTransfer']), jsonBig(f.names()));
    f = fakes({ requireLocalAuth: new Error('prompt unavailable') });
    thrownCheck(row, 'send: a device prompt that throws rejects the step, nothing signed (the record holds the old handler doing the same)',
      await flow.sendFromAccount(SEND_INPUT, f.effects, f.progress).then(() => null, (e) => e), f);
  });

  // The smart account's operation.
  await run('smart', async () => {
    let f = fakes({});
    let out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the endpoint check, the fee floor, "final", the spending limits, the device prompt, "approved", then the signature and the stamped submission; the transfer recorded at once',
      out.kind === 'sent' && out.userOpHash === '0xop' && out.record?.id === 'recorded-1' && out.bundle === BUNDLE &&
        flowsTo(f, ['endpointProblem', 'checkAaQuoteBeforeApproval', 'step:final', 'spendingGateForQuote', 'promptTitle', 'requireLocalAuth', 'afterDeviceApproval', 'progress:signing', 'signWith', 'broadcastStamped', 'sendAa', 'recordBridgeTransfer']),
      jsonBig(f.names()));
    row("smart: the session's endpoint compared; the fee floor checked with the session's bundler; a 'bridge' operation of the session signed for the account the quote was prepared from under the id of the wallet's key; recorded with its operation and no transaction",
      f.call('endpointProblem')?.[1] === SESSION_URL && f.call('checkAaQuoteBeforeApproval')?.[1] === BUNDLE.bundler && f.call('checkAaQuoteBeforeApproval')?.[2] === AA_QUOTE &&
        f.call('sendAa')?.[1] === BUNDLE && f.call('sendAa')?.[2] === SIGNER && f.call('sendAa')?.[3] === AA_QUOTE && jsonBig(f.call('sendAa')?.[4]) === jsonBig({ kind: 'bridge' }) &&
        f.call('signWith')?.[1] === KEY_CHAIN && f.call('signWith')?.[2] === PREPARED_FROM && f.call('afterDeviceApproval')?.[1] === f.step &&
        f.call('recordBridgeTransfer')?.[1] === PLAN && jsonBig(f.call('recordBridgeTransfer')?.[2]) === jsonBig({ sourceTxHash: null, userOpHash: '0xop', sentAt: SENT_AT }),
      jsonBig([f.call('signWith'), f.call('sendAa')?.[4], f.call('recordBridgeTransfer')?.[2]]));
    const gate = f.call('spendingGateForQuote')?.[1];
    row("smart: the spending limits are asked about the operation on the source network, for the regular account of the moment as owner and sender, through the session's endpoint",
      gate?.chain === SOURCE && gate?.owner === OWNER && gate?.from === OWNER && gate?.quote === AA_QUOTE && gate?.url === SESSION_URL, jsonBig(gate));
    f = fakes({});
    await flow.sendFromSmartAccount({ ...SMART_INPUT, bundleUrl: null }, f.effects, f.step, f.progress);
    row("smart: a session with no endpoint of its own: no endpoint compared, and the spending limits read through the screen's endpoint",
      f.names()[0] === 'checkAaQuoteBeforeApproval' && f.call('spendingGateForQuote')?.[1]?.url === SCREEN_URL, jsonBig(f.log.slice(0, 4)));
    // afterDeviceApproval resolves only when the screen has drawn the "approved" line: nothing may be signed before.
    let release;
    f = fakes({ afterDeviceApproval: () => new Promise((r) => { release = r; }) });
    const pending = flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
    const beforeRelease = f.names().includes('signWith') || f.names().includes('progress:signing');
    if (release) release();
    out = await pending;
    row('smart: nothing is signed, and the screen does not move on, until the "approved" stage has been drawn (afterDeviceApproval awaited)',
      typeof release === 'function' && !beforeRelease && out.kind === 'sent', jsonBig(f.names()));
    f = fakes({});
    out = await flow.sendFromSmartAccount({ ...SMART_INPUT, bundle: null }, f.effects, f.step, f.progress);
    row('smart: no session does nothing', out.kind === 'nothing' && f.log.length === 0, jsonBig(f.log));
    f = fakes({ endpointProblem: 'The endpoint changed.' });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the endpoint changed: no fee floor, nothing prompted, signed or sent', out.kind === 'endpoint-changed' && flowsTo(f, ['endpointProblem']), jsonBig(f.names()));
    f = fakes({ checkAaQuoteBeforeApproval: new Error('fee floor rose') });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the fee floor rose: back before "final", the spending limits and the prompt, with the quote',
      out.kind === 'fee-floor' && out.error.message === 'fee floor rose' && out.quote === AA_QUOTE && none(f, ['step:final', ...PROMPT_NAMES, ...SIGN_NAMES]), jsonBig(f.names()));
    f = fakes({ spendingGateForQuote: false });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: over the spending limits: nothing prompted, signed or sent', out.kind === 'over-limit' && none(f, ['requireLocalAuth', 'afterDeviceApproval', ...SIGN_NAMES]), jsonBig(f.names()));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: the prompt refused: no "approved" stage, nothing signed or sent',
      out.kind === 'not-approved' && out.message === REFUSED.message && none(f, ['afterDeviceApproval', 'progress:signing', ...SIGN_NAMES]), jsonBig(f.names()));
    f = fakes({ sendAa: new Error('bundler refused') });
    out = await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress);
    row('smart: a failed submission is a failure, with the quote, and nothing is recorded',
      out.kind === 'failed' && out.error.message === 'bundler refused' && out.quote === AA_QUOTE && none(f, ['recordBridgeTransfer']), jsonBig(f.names()));
    f = fakes({ requireLocalAuth: new Error('prompt unavailable') });
    thrownCheck(row, 'smart: a device prompt that throws rejects the step, nothing signed (the record holds the old handler doing the same)',
      await flow.sendFromSmartAccount(SMART_INPUT, f.effects, f.step, f.progress).then(() => null, (e) => e), f);
  });

  // The destination step of a stored transfer.
  await run('record step', async () => {
    let f = fakes({});
    let out = await flow.prepareRecordStep({ kind: 'mint', record: REC, from: OWNER }, f.effects);
    row("mint: prepared through the endpoint of now, from the account handed in (not the record's sender or recipient), for the record; the endpoint kept with the quote",
      out.kind === 'quoted' && out.quote.q === EOA_QUOTE && out.quote.url === NODE_URL && flowsTo(f, ['currentEndpoint', 'prepareBridgeMint']) &&
        f.call('prepareBridgeMint')?.[1] === NODE_URL && f.call('prepareBridgeMint')?.[2] === OWNER && f.call('prepareBridgeMint')?.[3] === REC,
      jsonBig(f.log));
    f = fakes({});
    out = await flow.prepareRecordStep({ kind: 'retry', record: REC, from: OWNER }, f.effects);
    row("delivery: prepared through the endpoint of now, from the account handed in (not the record's sender or recipient), for the record",
      out.kind === 'quoted' && out.quote.q === BURN_QUOTE && flowsTo(f, ['currentEndpoint', 'prepareBridgeRetry']) &&
        f.call('prepareBridgeRetry')?.[1] === NODE_URL && f.call('prepareBridgeRetry')?.[2] === OWNER && f.call('prepareBridgeRetry')?.[3] === REC,
      jsonBig(f.log));
    f = fakes({ currentEndpoint: new Error('The network changed while this screen was open. Start again.') });
    out = await flow.prepareRecordStep({ kind: 'mint', record: REC, from: OWNER }, f.effects);
    row('mint: an endpoint that cannot be used is a failure, and nothing is prepared', out.kind === 'failed' && none(f, ['prepareBridgeMint']), jsonBig(f.names()));

    f = fakes({});
    out = await flow.sendRecordStep(RECORD_STEP_INPUT, f.effects, f.progress);
    row("the destination step sent: the device prompt titled for it, then the signature for the account handed in under the id of the wallet's key, the send through the endpoint of its quote; its transaction kept on the record",
      out.kind === 'sent' && flowsTo(f, ['requireLocalAuth', 'progress:signing', 'signWith', 'sendEvm', 'updateBridgeTransfer']) &&
        f.call('requireLocalAuth')?.[1] === 'Mint the bridged USDC' && f.call('signWith')?.[1] === KEY_CHAIN && f.call('signWith')?.[2] === OWNER &&
        f.call('sendEvm')?.[1] === STEP_URL && f.call('sendEvm')?.[2] === SIGNER && f.call('sendEvm')?.[3] === EOA_QUOTE && f.call('sendEvm')?.[4] === EXPLORER &&
        f.call('updateBridgeTransfer')?.[1] === REC.id && jsonBig(f.call('updateBridgeTransfer')?.[2]) === jsonBig({ retryTxHash: '0xsent' }),
      jsonBig(f.log));
    f = fakes({});
    await flow.sendRecordStep({ ...RECORD_STEP_INPUT, explorerTxBase: '' }, f.effects, f.progress);
    row('the destination step sent: no explorer is handed on as none', f.call('sendEvm')?.[4] === null, jsonBig(f.call('sendEvm')?.[4]));
    f = fakes({});
    out = await flow.sendRecordStep({ ...RECORD_STEP_INPUT, quote: null }, f.effects, f.progress);
    row('the destination step: no quote does nothing', out.kind === 'nothing' && f.log.length === 0, jsonBig(f.log));
    f = fakes({});
    out = await flow.sendRecordStep({ ...RECORD_STEP_INPUT, quote: { q: FAILED_QUOTE, url: STEP_URL } }, f.effects, f.progress);
    row('the destination step: a failed pre-flight simulation: nothing prompted, signed or sent', out.kind === 'simulation-failed' && out.reason === 'execution reverted: 51' && f.log.length === 0, jsonBig(f.names()));
    f = fakes({ requireLocalAuth: REFUSED });
    out = await flow.sendRecordStep(RECORD_STEP_INPUT, f.effects, f.progress);
    row('the destination step: the prompt refused: nothing signed, sent or kept', out.kind === 'not-approved' && out.message === REFUSED.message && none(f, ['progress:signing', 'signWith', 'sendEvm', 'updateBridgeTransfer']), jsonBig(f.names()));
    f = fakes({ sendEvm: new Error('rejected') });
    out = await flow.sendRecordStep(RECORD_STEP_INPUT, f.effects, f.progress);
    row('the destination step: a failed send is a failure, and nothing is kept on the record', out.kind === 'failed' && none(f, ['updateBridgeTransfer']), jsonBig(f.names()));
    f = fakes({ requireLocalAuth: new Error('prompt unavailable') });
    thrownCheck(row, 'the destination step: a device prompt that throws rejects the step, nothing signed (the record holds the old handler doing the same)',
      await flow.sendRecordStep(RECORD_STEP_INPUT, f.effects, f.progress).then(() => null, (e) => e), f);
  });

  // The table.
  await run('table', async () => {
    const A = flow.BRIDGE_PHASE_AFTER;
    row('the phase table: back to the form; a review to its preparing view, then the confirm of its path (the approval first when needed); a signature to its sending view; a send to the success view, or back to its confirm when it fails',
      A.back === 'form' && A.review.preparing === 'preparing' && A.review['aa-ready'] === 'aa-confirm' && A.review.approve === 'approve' && A.review.main === 'confirm' &&
        A.approve.signing === 'approving' && A.approve['burn-quoted'] === 'confirm' && A.approve.failed === 'approve' &&
        A.send.signing === 'sending' && A.send.sent === 'success' && A.send.failed === 'confirm' && A.smartSend.signing === 'aa-sending' && A.smartSend.sent === 'success',
      jsonBig(A));
  });
  return rows;
}

/** The row of a step that must reject with the device prompt's error, having signed nothing. */
function thrownCheck(row, name, thrown, f) {
  row(name, thrown instanceof Error && thrown.message === 'prompt unavailable' && none(f, ['afterDeviceApproval', 'progress:signing', ...SIGN_NAMES]), jsonBig(f.names()));
}

const FLOW = await import(pathToFileURL(join(APP_ROOT, FLOW_FILE)).href);
const REAL_ROWS = await stepRows(FLOW);
for (const [name, ok, detail] of REAL_ROWS) check(name, ok, detail);

const flowMutants = mutantLoader({ root: APP_ROOT, tag: 'bridge-flow' });
/** A mutant of bridge-flow.ts, caught when the row named `rowName` fails on it. */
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
  track: 'tracking: the record asked about through the readers handed in, and the answer kept on that record with the time of now, the record marked busy while it is asked',
  trackFails: 'tracking: a failed read keeps its sentence and the time on the record, and nothing else',
  trackAgain: 'tracking: a transfer already being checked is not asked about again',
  reverted: "a smart-account receipt: a reverted operation is the transfer failed, with its bundle transaction, the time and the record's sentence",
  included: 'a smart-account receipt: an included operation gives the record its bundle transaction, and one with no transaction changes nothing',
  wait: "a smart-account receipt: waited for through the operation's session, two minutes, every three seconds",
  reset: 'reset: the list forgotten, then read again; it is writable only when the new read says so, and read-only when either fails',
  quoteRegular: 'quote (regular account): asked of the source network for the destination chosen, from the regular account to itself, with the readers of the endpoint handed in; no smart account read',
  quoteSmart: 'quote (smart account): the smart account read for the regular account through the session, and the quote asked of the source network from the smart account to the regular account',
  quoteToSmart: 'quote (regular account, USDC to the smart account): sent by the regular account, received by the smart account',
  rows: 'Get quotes: the endpoint of now read once, then every row quoted through it (or the endpoint the failover moves to), bounded by the deadline, each row its fees and its time',
  rowsFailover: 'Get quotes: a row the failover moves is quoted through the endpoint it moved to',
  rowFails: "Get quotes: a row that fails keeps its error's sentence as its warning, and the other rows are still quoted",
  reviewApprove: "review (regular account, USDC): the endpoint of now, or the one the failover moves to; the plan quoted through it; the approval's need read through it; the exact approval prepared for the regular account through it; bounded by the deadline",
  reviewMoved: 'review (regular account, test ETH): no approval asked about; the transfer prepared through the endpoint the failover moved to, which is handed back as moved',
  reviewSmart: "review (smart account): the plan quoted through the session's node, then one operation prepared for the regular account's smart account in that session, bounded by the deadline; nothing of the regular account",
  approveOrder: 'approve: the endpoint check, the device prompt (no spending limits: the approval moves nothing), the signature and the send, then the wait for the allowance, then the burn quoted',
  approveArgs: "approve: signed for the account the quote was prepared from under the id of the wallet's key; sent through the endpoint of the quote; the prompt titled for the plan",
  approveWait: "approve: the allowance waited for through the endpoint of the quote, of USDC, held by the regular account of the moment for the spender, of the exact amount; the burn quoted there for the regular account of the moment",
  approveRefused: 'approve: the prompt refused: nothing signed or sent',
  sendOrder: 'send: the endpoint check, the spending limits, the device prompt, then the signature and the stamped send; the transfer recorded at once',
  sendArgs: "send: signed for the account the quote was prepared from under the id of the wallet's key; sent through the endpoint of the quote; recorded with its transaction, no operation, and the time the broadcast returned",
  sendGate: 'send: the spending limits are asked about the quote on the source network, for the regular account of the moment as owner and the account the quote was prepared from as sender, through the endpoint of the quote',
  smartOrder: 'smart: the endpoint check, the fee floor, "final", the spending limits, the device prompt, "approved", then the signature and the stamped submission; the transfer recorded at once',
  smartArgs: "smart: the session's endpoint compared; the fee floor checked with the session's bundler; a 'bridge' operation of the session signed for the account the quote was prepared from under the id of the wallet's key; recorded with its operation and no transaction",
  smartGate: "smart: the spending limits are asked about the operation on the source network, for the regular account of the moment as owner and sender, through the session's endpoint",
  mintPrepare: "mint: prepared through the endpoint of now, from the account handed in (not the record's sender or recipient), for the record; the endpoint kept with the quote",
  retryPrepare: "delivery: prepared through the endpoint of now, from the account handed in (not the record's sender or recipient), for the record",
  stepSend: "the destination step sent: the device prompt titled for it, then the signature for the account handed in under the id of the wallet's key, the send through the endpoint of its quote; its transaction kept on the record",
  table: 'the phase table: back to the form; a review to its preparing view, then the confirm of its path (the approval first when needed); a signature to its sending view; a send to the success view, or back to its confirm when it fails',
};
const SPENDING_AND_PROMPT_SEND = "  const withinLimits = await spendingGateForQuote({ chain: input.caip2, owner, from: input.preparedFrom ?? owner, quote: eoaQuote, url: sendUrl });\n  if (!withinLimits) return { kind: 'over-limit' };\n  const auth = await requireLocalAuth(promptTitle(plan));\n";
const SMART_FLOOR = "  try {\n    await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);\n  } catch (error) {\n    return { kind: 'fee-floor', error, quote: aaQuote };\n  }\n";
const QUOTE_SMART = "      caip2,\n      destinationChainId: chosenDestination,\n      providerId: provider,\n      amount,\n      sender: smartAddress,";
const QUOTE_REGULAR = "    caip2,\n    destinationChainId: chosenDestination,\n    providerId: provider,\n    amount,\n    sender: owner,";
const SWAPPED_NETWORKS = "      caip2: `eip155:${chosenDestination}`,\n      destinationChainId: Number(caip2.split(':')[1]),\n      providerId: provider,\n      amount,\n";
for (const [what, pairs, rowName] of [
  // The paying account: one input with two values; each handed the other must fail.
  ['the regular account quoted when the smart account pays', [["if (payer === 'smart' && bundle && smartAddress !== null) {", "if (payer !== 'smart' && bundle && smartAddress !== null) {"]], R.quoteSmart],
  ['the smart account quoted when the regular account pays', [["if (payer === 'smart' && bundle && smartAddress !== null) {", 'if (bundle && smartAddress !== null) {'], ["bundle && (payer === 'smart' || recipientKind === 'smart-account')", 'bundle']], R.quoteRegular],
  ['the review of the smart account taken for the regular account', [["  if (input.payer === 'smart') {", "  if (input.payer !== 'smart') {"]], R.reviewSmart],
  ['the review of the regular account taken for the smart account', [["  if (input.payer === 'smart') {", "  if (input.payer === 'smart' || input.payer === 'regular') {"]], R.reviewApprove],
  // The source and the destination, each handed where the other is expected.
  ["the smart account's quote asked with the destination as the source network and the source as the destination", [[QUOTE_SMART, `${SWAPPED_NETWORKS}      sender: smartAddress,`]], R.quoteSmart],
  ["the regular account's quote asked with the destination as the source network and the source as the destination", [[QUOTE_REGULAR, `${SWAPPED_NETWORKS}    sender: owner,`]], R.quoteRegular],
  ["the regular account's quote asked from its recipient to its sender", [["    sender: owner,\n    senderKind: 'regular',\n    recipient,", "    sender: recipient,\n    senderKind: 'regular',\n    recipient: owner,"]], R.quoteToSmart],
  ["the smart account's quote sent to the smart account instead of the recipient", [["      sender: smartAddress,\n      senderKind: 'smart-account',\n      recipient,", "      sender: smartAddress,\n      senderKind: 'smart-account',\n      recipient: smartAddress,"]], R.quoteSmart],
  ["the smart account's quote sent from the regular account", [["      sender: smartAddress,\n      senderKind: 'smart-account',", "      sender: owner,\n      senderKind: 'smart-account',"]], R.quoteSmart],
  ["the quote's readers built for no endpoint (the source read through its default node)", [["      nativeSymbol: symbol,\n      readers: readersFor(sourceUrl),\n    });\n  }\n", "      nativeSymbol: symbol,\n      readers: readersFor(null),\n    });\n  }\n"]], R.quoteSmart],
  ["the send's spending limits asked on the destination network", [['spendingGateForQuote({ chain: input.caip2, owner, from: input.preparedFrom ?? owner,', 'spendingGateForQuote({ chain: plan.destinationCaip2, owner, from: input.preparedFrom ?? owner,']], R.sendGate],
  ["the smart account's spending limits asked on the destination network", [['spendingGateForQuote({ chain: input.caip2, owner, from: owner,', 'spendingGateForQuote({ chain: plan.destinationCaip2, owner, from: owner,']], R.smartGate],
  ['the send signed under the source network instead of the id of the wallet\'s key', [['await signWith(input.keyChain, input.preparedFrom ?? \'\', (signer) =>\n      broadcastStamped(', "await signWith(input.caip2, input.preparedFrom ?? '', (signer) =>\n      broadcastStamped("]], R.sendArgs],
  ['the approval signed under the source network instead of the id of the wallet\'s key', [["const sent = await signWith(input.keyChain, input.preparedFrom ?? '', (signer) => sendEvm(approveUrl,", "const sent = await signWith(plan.sourceCaip2, input.preparedFrom ?? '', (signer) => sendEvm(approveUrl,"]], R.approveArgs],
  ['the smart-account operation signed under the source network instead of the id of the wallet\'s key', [["} = await signWith(input.keyChain, input.preparedFrom ?? '', (signer) => broadcastStamped(() => sendAa(", "} = await signWith(input.caip2, input.preparedFrom ?? '', (signer) => broadcastStamped(() => sendAa("]], R.smartArgs],
  ["the destination step signed under the destination network instead of the id of the wallet's key", [['const sent = await signWith(input.keyChain, input.from,', 'const sent = await signWith(record.destinationCaip2, input.from,']], R.stepSend],
  ["the destination step signed under the source network instead of the id of the wallet's key", [['const sent = await signWith(input.keyChain, input.from,', 'const sent = await signWith(record.sourceCaip2, input.from,']], R.stepSend],
  ["the mint prepared for the transfer's sender (the source's account) instead of the account handed in", [['await prepareBridgeMint(ep.url, input.from, input.record)', 'await prepareBridgeMint(ep.url, input.record.sender, input.record)']], R.mintPrepare],
  ["the mint prepared for the transfer's recipient (the destination's account) instead of the account handed in", [['await prepareBridgeMint(ep.url, input.from, input.record)', 'await prepareBridgeMint(ep.url, input.record.recipient, input.record)']], R.mintPrepare],
  ["the delivery prepared for the transfer's sender instead of the account handed in", [['await prepareBridgeRetry(ep.url, input.from, input.record)', 'await prepareBridgeRetry(ep.url, input.record.sender, input.record)']], R.retryPrepare],
  ["the destination step signed for the transfer's sender instead of the account handed in", [['const sent = await signWith(input.keyChain, input.from,', 'const sent = await signWith(input.keyChain, record.sender,']], R.stepSend],
  ["the destination step signed for the transfer's recipient instead of the account handed in", [['const sent = await signWith(input.keyChain, input.from,', 'const sent = await signWith(input.keyChain, record.recipient,']], R.stepSend],
  ['the mint and the delivery swapped', [["input.kind === 'mint' ? await prepareBridgeMint(", "input.kind !== 'mint' ? await prepareBridgeMint("]], R.mintPrepare],
  ["the destination step's transaction kept on another record", [['    updateBridgeTransfer(record.id, { retryTxHash: sent.txid });', "    updateBridgeTransfer('', { retryTxHash: sent.txid });"]], R.stepSend],
  // The account a quote was prepared from, and the account of the moment.
  ['the send signed for the regular account of the moment instead of the account the quote was prepared from', [["await signWith(input.keyChain, input.preparedFrom ?? '', (signer) =>\n      broadcastStamped(", 'await signWith(input.keyChain, owner, (signer) =>\n      broadcastStamped(']], R.sendArgs],
  ['the approval signed for the regular account of the moment instead of the account the quote was prepared from', [["const sent = await signWith(input.keyChain, input.preparedFrom ?? '', (signer) => sendEvm(approveUrl,", 'const sent = await signWith(input.keyChain, owner, (signer) => sendEvm(approveUrl,']], R.approveArgs],
  ['the smart-account operation signed for the regular account of the moment instead of the account the quote was prepared from', [["} = await signWith(input.keyChain, input.preparedFrom ?? '', (signer) => broadcastStamped(() => sendAa(", '} = await signWith(input.keyChain, owner, (signer) => broadcastStamped(() => sendAa(']], R.smartArgs],
  ['the spending limits of the send told the owner as sender', [['from: input.preparedFrom ?? owner, quote: eoaQuote,', 'from: owner, quote: eoaQuote,']], R.sendGate],
  ['the allowance waited for with the owner and the spender swapped', [['waitForAllowance(approveUrl, approval.token, owner, approval.spender, approval.amount)', 'waitForAllowance(approveUrl, approval.token, approval.spender, owner, approval.amount)']], R.approveWait],
  ['the allowance waited for of the spender instead of USDC', [['waitForAllowance(approveUrl, approval.token, owner, approval.spender, approval.amount)', 'waitForAllowance(approveUrl, approval.spender, owner, approval.spender, approval.amount)']], R.approveWait],
  ['the burn after the approval quoted for the spender', [['const burn = await prepareBridgeSend(approveUrl, owner, plan);', 'const burn = await prepareBridgeSend(approveUrl, approval.spender, plan);']], R.approveWait],
  ['the exact approval prepared for the recipient', [["return { p, q: await prepareBridgeApprove(ep.url, owner, p), step: 'approve' as const };", "return { p, q: await prepareBridgeApprove(ep.url, p.recipient, p), step: 'approve' as const };"]], R.reviewApprove],
  ['the smart-account operation prepared for the recipient', [['q: await prepareBridgeAa(bundle, owner, p)', 'q: await prepareBridgeAa(bundle, p.recipient, p)']], R.reviewSmart],
  // The endpoints.
  ['the regular review prepared through the endpoint before the failover', [["return { p, q: await prepareBridgeSend(ep.url, owner, p), step: 'main' as const };", "return { p, q: await prepareBridgeSend(start.url, owner, p), step: 'main' as const };"]], R.reviewMoved],
  ["the approval's need read through the endpoint before the failover", [['await bridgeNeedsApproval(transportFor(ep.url), p)', 'await bridgeNeedsApproval(transportFor(start.url), p)']], R.reviewApprove],
  ["the smart account's plan quoted through the endpoint of the regular account", [['const p = await quote(amount, provider, aaUrl);', "const p = await quote(amount, provider, 'https://node.example/rpc');"]], R.reviewSmart],
  ['a row quoted through the endpoint before the failover', [['callWithFailover(start, (ep) => quote(amount, id, ep.url))', 'callWithFailover(start, () => quote(amount, id, start.url))']], R.rowsFailover],
  ['the send through the endpoint of now instead of the one it was prepared through', [['sendEvm(sendUrl, signer, eoaQuote, input.explorerTxBase)', "sendEvm('https://node.example/rpc', signer, eoaQuote, input.explorerTxBase)"]], R.sendArgs],
  ['the allowance waited for through the endpoint of now', [['waitForAllowance(approveUrl, approval.token,', "waitForAllowance('https://node.example/rpc', approval.token,"]], R.approveWait],
  ["the smart account's spending limits read through the screen's endpoint instead of the session's", [['url: bundleUrl ?? input.url });', 'url: input.url ?? bundleUrl });']], R.smartGate],
  ["the smart account's endpoint compared as the screen's", [['const changed = bundleUrl ? await endpointProblem(bundleUrl) : null;', 'const changed = input.url ? await endpointProblem(input.url) : null;']], R.smartArgs],
  ["the destination step sent through the endpoint of now instead of the one of its quote", [['sendEvm(quote.url, signer, quote.q, input.explorerTxBase || null)', "sendEvm('https://node.example/rpc', signer, quote.q, input.explorerTxBase || null)"]], R.stepSend],
  ['the destination step prepared with the endpoint of now not kept', [['return { kind: \'quoted\', quote: { q, url: ep.url } };', "return { kind: 'quoted', quote: { q, url: '' } };"]], R.mintPrepare],
  // The order of the gates: a gate moved after the device prompt, the prompt removed, a refusal ignored.
  ['the spending limits asked after the device prompt in the send', [[SPENDING_AND_PROMPT_SEND, "  const auth = await requireLocalAuth(promptTitle(plan));\n  const withinLimits = await spendingGateForQuote({ chain: input.caip2, owner, from: input.preparedFrom ?? owner, quote: eoaQuote, url: sendUrl });\n  if (!withinLimits) return { kind: 'over-limit' };\n"]], R.sendOrder],
  ['the endpoint check skipped in the send', [["  const changed = await endpointProblem(sendUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n", '']], R.sendOrder],
  ['a changed endpoint ignored in the approval', [["  const changed = await endpointProblem(approveUrl);\n  if (changed) return { kind: 'endpoint-changed', message: changed };\n", '  await endpointProblem(approveUrl);\n']], 'approve: the endpoint changed: nothing prompted, signed or sent'],
  ['a failed simulation not refused in the send', [["  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };\n  const withinLimits", '  const withinLimits']],
    'send: a failed pre-flight simulation, after the endpoint check: no spending check, nothing prompted, signed or sent'],
  ['a failed simulation not refused in the approval', [["  if (!eoaQuote.simulation.ok) return { kind: 'simulation-failed', reason: eoaQuote.simulation.reason };\n  const auth", '  const auth']],
    'approve: a failed pre-flight simulation, after the endpoint check: nothing prompted, signed or sent'],
  ['over the spending limits ignored in the send', [["  if (!withinLimits) return { kind: 'over-limit' };\n  const auth = await requireLocalAuth(promptTitle(plan));\n  if (!auth.ok) return { kind: 'not-approved', message: auth.message };\n  progress({ kind: 'signing' });\n  try {\n    const { value: sent", "  void withinLimits;\n  const auth = await requireLocalAuth(promptTitle(plan));\n  if (!auth.ok) return { kind: 'not-approved', message: auth.message };\n  progress({ kind: 'signing' });\n  try {\n    const { value: sent"]],
    'send: over the spending limits: nothing prompted, signed or sent'],
  ['the device prompt removed from the approval', [["  const auth = await requireLocalAuth(promptTitle(plan));\n  if (!auth.ok) return { kind: 'not-approved', message: auth.message };\n  progress({ kind: 'signing' });\n  try {\n    const sent", "  progress({ kind: 'signing' });\n  try {\n    const sent"]], R.approveOrder],
  ['a refused prompt ignored in the approval', [["  const auth = await requireLocalAuth(promptTitle(plan));\n  if (!auth.ok) return { kind: 'not-approved', message: auth.message };\n  progress({ kind: 'signing' });\n  try {\n    const sent", "  const auth = await requireLocalAuth(promptTitle(plan));\n  void auth;\n  progress({ kind: 'signing' });\n  try {\n    const sent"]], R.approveRefused],
  ['a refused prompt ignored in the destination step', [["  const auth = await requireLocalAuth(input.title);\n  if (!auth.ok) return { kind: 'not-approved', message: auth.message };\n", '  await requireLocalAuth(input.title);\n']], 'the destination step: the prompt refused: nothing signed, sent or kept'],
  ['a failed simulation not refused in the destination step', [["  if (!quote.q.simulation.ok) return { kind: 'simulation-failed', reason: quote.q.simulation.reason };\n", '']], 'the destination step: a failed pre-flight simulation: nothing prompted, signed or sent'],
  ['the destination step prompted with another title', [['const auth = await requireLocalAuth(input.title);', "const auth = await requireLocalAuth('');"]], R.stepSend],
  ['the fee floor checked after the device prompt in the smart-account operation', [
    [SMART_FLOOR, ''],
    ['  await afterDeviceApproval(step);\n', `  await afterDeviceApproval(step);\n${SMART_FLOOR}`],
  ], 'smart: the fee floor rose: back before "final", the spending limits and the prompt, with the quote'],
  ['the "final" stage dropped', [["  step('final');\n", '  void step;\n']], R.smartOrder],
  ['the endpoint check skipped in the smart-account operation', [["  if (changed) return { kind: 'endpoint-changed', message: changed };\n  try {\n    await checkAaQuoteBeforeApproval", '  void changed;\n  try {\n    await checkAaQuoteBeforeApproval']],
    'smart: the endpoint changed: no fee floor, nothing prompted, signed or sent'],
  ['over the spending limits ignored in the smart-account operation', [["  if (!withinLimits) return { kind: 'over-limit' };\n  const auth = await requireLocalAuth(promptTitle(plan));\n  if (!auth.ok) return { kind: 'not-approved', message: auth.message };\n  await afterDeviceApproval", '  void withinLimits;\n  const auth = await requireLocalAuth(promptTitle(plan));\n  if (!auth.ok) return { kind: \'not-approved\', message: auth.message };\n  await afterDeviceApproval']],
    'smart: over the spending limits: nothing prompted, signed or sent'],
  ['the "approved" stage not awaited', [['  await afterDeviceApproval(step);', '  void afterDeviceApproval(step);']],
    'smart: nothing is signed, and the screen does not move on, until the "approved" stage has been drawn (afterDeviceApproval awaited)'],
  ["the smart-account submission without the 'bridge' kind", [["sendAa(bundle, signer, aaQuote, { kind: 'bridge' })", "sendAa(bundle, signer, aaQuote, { kind: 'other' } as never)"]], R.smartArgs],
  ['the smart account\'s transfer recorded with no operation', [['recordBridgeTransfer(plan, { sourceTxHash: null, userOpHash, sentAt });', 'recordBridgeTransfer(plan, { sourceTxHash: null, userOpHash: null, sentAt });']], R.smartArgs],
  ['the transfer recorded with no transaction', [['recordBridgeTransfer(plan, { sourceTxHash: sent.txid, userOpHash: null, sentAt });', 'recordBridgeTransfer(plan, { sourceTxHash: null, userOpHash: sent.txid, sentAt });']], R.sendArgs],
  ['the transfer recorded with the time before the broadcast', [['const { value: sent, sentAt } = await signWith(', 'const { value: sent } = await signWith('], ['recordBridgeTransfer(plan, { sourceTxHash: sent.txid, userOpHash: null, sentAt });', 'recordBridgeTransfer(plan, { sourceTxHash: sent.txid, userOpHash: null, sentAt: 0 });']], R.sendArgs],
  ['the burn after the approval quoted before the allowance is seen', [['    if (!confirmed) return { kind: \'not-confirmed\', txid: sent.txid };\n', '']], "approve: an allowance not seen in time: not confirmed, with the approval's transaction, and no burn quoted"],
  // Tracking, the receipt and the list.
  ['a transfer being checked asked about again', [['  if (inFlight.has(record.id)) return;\n', '']], R.trackAgain],
  ['a transfer never released after its check', [['    inFlight.delete(record.id);\n', '']], R.track],
  ['the answer of tracking kept without its time', [['updateBridgeTransfer(record.id, trackedPatch(record, status, now()));', 'updateBridgeTransfer(record.id, trackedPatch(record, status, 0));']], R.track],
  ['a failed tracking read kept without its sentence', [['updateBridgeTransfer(record.id, { checkedAt: now(), checkError: bridgeCheckErrorText(e) });', 'updateBridgeTransfer(record.id, { checkedAt: now(), checkError: null });']], R.trackFails],
  ['a reverted operation kept as included', [['  if (summary.success === false) {', '  if (summary.success === null) {']], R.reverted],
  ['an included operation kept without its transaction', [['  if (summary.txHash) return { sourceTxHash: summary.txHash };\n', '']], R.included],
  ['the receipt waited for a shorter time', [['{ timeoutMs: 120_000, pollMs: 3_000 }', '{ timeoutMs: 60_000, pollMs: 3_000 }']], R.wait],
  ['a failed reset leaving the list writable', [['  } catch {\n    return true;\n  }\n}', '  } catch {\n    return false;\n  }\n}']], R.reset],
  // The table.
  ["a phase of the flow's table changed: a failed approval goes to the transfer's confirm", [["approve: { signing: 'approving', 'burn-quoted': 'confirm', failed: 'approve' },", "approve: { signing: 'approving', 'burn-quoted': 'confirm', failed: 'confirm' },"]], R.table],
]) {
  await flowMutant(what, pairs, rowName);
}

// ---------------------------------------------------------------------------
// 4. What bridge-flow.ts loads and reaches
// ---------------------------------------------------------------------------

console.log('\ncheck-bridge-flow: 4. bridge-flow.ts loads and reaches nothing of React Native, AsyncStorage, the key vault or the device prompt');
{
  const NATIVE = /^(react-native|@react-native-async-storage\/async-storage|expo-secure-store|expo-local-authentication)(\/|$)/;
  // The wallet provider is WalletContext.tsx and the hooks it is composed of (wallet-provider-source.mjs).
  const VAULT_FILES = ['src/wallet/storage.ts', 'src/wallet/store-keys.ts', 'src/wallet/biometric.ts', ...WALLET_PROVIDER_FILES];
  // Loading bridge-flow.ts loads nothing: its import closure (every file it imports at run time, and every file those
  // import) is the file itself, with no package. Its type imports are erased.
  const closureOf = (q) => q.importClosure(FLOW_FILE);
  const c = closureOf(appSource);
  check('bridge-flow.ts loads nothing at run time: its import closure is the file itself, with no package and no dynamic load',
    json(c.files) === json([FLOW_FILE]) && c.packages.length === 0 && c.dynamic.length === 0 && c.unresolved.length === 0, json(c));
  const helperImport = appSource.withOverlay({
    'src/screens/bridge/moved-call-mutant.ts': "import { readPhrase } from '../../wallet/storage';\nexport const moved = readPhrase;\n",
    [FLOW_FILE]: appSource.withCallInjected(FLOW_FILE, null, { importLine: "import { moved } from './moved-call-mutant';", statement: 'void moved;' }),
  });
  check('mutant caught: storage.ts imported by a new file that bridge-flow.ts imports', closureOf(helperImport).files.includes('src/wallet/storage.ts'));
  const nativeImport = appSource.withOverlay({ [FLOW_FILE]: `import { Alert } from 'react-native';\n${readApp(FLOW_FILE)}` });
  check('mutant caught: bridge-flow.ts importing react-native', closureOf(nativeImport).packages.some((p) => NATIVE.test(p.module)), json(closureOf(nativeImport).packages));
  // Every effect bridge-flow.ts uses comes in as a parameter (the list "bridge: bridge-flow.ts" names each one);
  // nothing it runs, in itself or in any app file it calls, reaches React Native, AsyncStorage, the secure store, the
  // device prompt's module or the key vault.
  const rows = reachCheckRows(appSource, {
    label: 'bridge-flow.ts: no React Native, AsyncStorage, key vault or device prompt',
    rel: FLOW_FILE,
    forbidden: (n) => NATIVE.test(n) || /^(readPhrase|loadMnemonic|mnemonicToSeed|readSecureItem|AsyncStorage)$/.test(n),
    forbiddenFile: (f) => VAULT_FILES.includes(f),
    mutant: [
      { name: 'Alert', from: 'react-native', call: (n) => `${n}.alert('x')` },
      { name: 'requireLocalAuth', from: '../../wallet/biometric', call: (n) => `${n}('x')` },
      { name: 'readPhrase', from: '../../wallet/storage', call: (n) => `${n}('x')` },
    ],
    expected: blindSpotList('bridge: bridge-flow.ts'),
    listName: '"bridge: bridge-flow.ts"',
  });
  for (const [name, ok, detail] of rows) check(name, ok, detail);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
