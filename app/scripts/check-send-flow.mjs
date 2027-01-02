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
//      out), the world's values kept apart, and mutants of the screen's parts
//      (the screen's file and its send step, src/screens/send/send-flow.ts),
//      each planted in the part that holds its anchor: the key read moved
//      before the device prompt for every family and source, the gates moved
//      or dropped for every family and source, and mutants of the screen's
//      steps caught by the record. Last, the send step's import closure: it
//      loads no file and no package, so it cannot open a key; the key is
//      opened only inside the wallet's signWith, which the screen hands in.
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

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, failed, passed } from './harness.mjs';
import { APP_ROOT, appSource } from './source-query.mjs';
import { WALLET_PROVIDER_FILES } from './wallet-provider-source.mjs';
import { flowTrace, scenarioConfusableProblems } from './flow-trace.mjs';
import * as FLOW_TRACE from './flow-trace.mjs';
import { probeRows } from './flow-trace-probe.mjs';
import { SEND_TABLE, SEND_WORLD_RULE, T, WORLD_CONSTANTS, runScenario, scenarios, screenFilesLoaded, withListIds } from './send-trace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'send-trace-before.json');
const SCREEN_FILE = 'src/screens/SendScreen.tsx';
const FLOW_FILE = 'src/screens/send/send-flow.ts';
const json = (v) => JSON.stringify(v);
const readApp = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');

/** The traces of the scenarios of a tree (all, or those of `names`), with `overlay` texts in place of files. */
async function tracesOf(overlay = null, names = null) {
  const out = {};
  for (const [name, scenario] of Object.entries(scenarios())) {
    if (names !== null && !names.includes(name)) continue;
    out[name] = await runScenario(scenario, { overlay });
  }
  return out;
}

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
const RECORD = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')).scenarios;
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

// ---- No key before the device prompt, held by behaviour over every scenario.
const PASSKEY_PRESSES = [T.passkeySendEvm, T.passkeySendUsdc];
const FINAL_PRESSES = [T.sendEvm, T.sendBtc, T.sendSignet, T.sendDoge, T.sendSol, T.sendSolDevnet, T.sendUsdc, T.sendNft, T.aaSendEvm, T.aaSendUsdc, ...PASSKEY_PRESSES];
const KEY_OPENINGS = ['readPhrase', 'importedKeyVault.read'];
/** The sends that use the key signWith hands out. */
const KEY_SENDS = ['sendEvm', 'sendErc20', 'sendNft', 'sendSol', 'sendUtxo', 'sendAa'];
/**
 * The scenarios of `traces` in which a device prompt comes before a final
 * press, signWith comes without an approved device prompt after the latest
 * final press, a key is opened outside a signWith of that press, a send that
 * signs comes without that signWith, the passkey's press reaches a device
 * prompt, signWith or a key, or the run stopped; as lines.
 */
function keyProblems(traces) {
  const out = [];
  for (const [name, t] of Object.entries(traces)) {
    const stopped = t.find((e) => e[0] === 'error');
    if (stopped) out.push(`${name}: did not run (${json(stopped).slice(0, 160)})`);
    let pressed = false;
    let passkey = false;
    let approved = false;
    let signing = false;
    t.forEach((e, i) => {
      if (e[0] === 'press' && FINAL_PRESSES.includes(e[1])) {
        pressed = true;
        passkey = PASSKEY_PRESSES.includes(e[1]);
        approved = false;
        signing = false;
      }
      if (e[0] === 'auth' && e[1] === 'ok') approved = true;
      if (e[0] !== 'call') return;
      if (e[1] === 'requireLocalAuth') {
        if (!pressed) out.push(`${name}: event ${i}: the device prompt before the final press`);
        if (passkey) out.push(`${name}: event ${i}: the device prompt on the passkey's path`);
      }
      if (e[1] === 'signWith') {
        if (passkey) out.push(`${name}: event ${i}: signWith on the passkey's path`);
        else if (!pressed || !approved) out.push(`${name}: event ${i}: signWith ${pressed ? 'without an approved device prompt after the final press' : 'before the final press'}`);
        signing = true;
      }
      if (KEY_OPENINGS.includes(e[1]) && (!signing || passkey)) out.push(`${name}: event ${i}: ${e[1]} outside signWith`);
      if (KEY_SENDS.includes(e[1]) && !signing) out.push(`${name}: event ${i}: ${e[1]} without signWith`);
    });
  }
  return out;
}
const NO_KEY = 'NO KEY BEFORE THE DEVICE PROMPT: in every scenario of every family and source (Ethereum and its test networks, the token, the NFT, Bitcoin, Bitcoin signet, Dogecoin, Solana and its devnet; the regular account, an imported key, the smart account with the owner\'s key, with the fee in USDC and with the passkey), no device prompt before the final press, no signWith before an approved device prompt of that press, no key opened (the phrase or an imported key) outside that signWith, no send that signs without it, no device prompt, signWith or key on the passkey\'s path, and every scenario ran (an import of the key vault, which has no stand-in, stops every run)';
{
  const problems = keyProblems(NOW);
  const signed = Object.values(NOW).filter((t) => t.some((e) => e[0] === 'call' && e[1] === 'signWith')).length;
  const opened = Object.values(NOW).filter((t) => t.some((e) => e[0] === 'call' && KEY_OPENINGS.includes(e[1]))).length;
  check(NO_KEY, problems.length === 0 && signed >= 40 && opened >= 40, `${problems.slice(0, 3).join('; ')} (scenarios that call signWith ${signed}, that open a key ${opened})`);
}

// ---- A cancelled device prompt, or a spending gate that refuses, ends the send.
const AFTER_PROMPT = ['signWith', ...KEY_OPENINGS, ...KEY_SENDS, 'sendPasskeyCalls', 'afterDeviceApproval'];
/** The scenarios in which anything of the send follows a refused prompt, or anything after the gate follows its refusal, before the next press; as lines. */
function endProblems(traces) {
  const out = [];
  for (const [name, t] of Object.entries(traces)) {
    let refusedPrompt = false;
    let refusedLimit = false;
    t.forEach((e, i) => {
      if (e[0] === 'press') {
        refusedPrompt = false;
        refusedLimit = false;
      }
      if (e[0] === 'auth' && e[1] !== 'ok') refusedPrompt = true;
      if (e[0] === 'spending' && e[1] === false) refusedLimit = true;
      if (e[0] !== 'call') return;
      if (refusedPrompt && AFTER_PROMPT.includes(e[1])) out.push(`${name}: event ${i}: ${e[1]} after the device prompt was refused`);
      if (refusedLimit && ['requireLocalAuth', ...AFTER_PROMPT].includes(e[1])) out.push(`${name}: event ${i}: ${e[1]} after the spending gate refused`);
    });
  }
  return out;
}
const ENDS = 'A REFUSAL ENDS THE SEND: in every scenario, nothing of the send (signWith, a key, a send, the "approved" stage) follows a cancelled or failed device prompt, and nothing from the device prompt on follows a refusal of the spending gate, until the next press';
{
  const problems = endProblems(NOW);
  const cancelled = Object.values(NOW).filter((t) => t.some((e) => e[0] === 'auth' && e[1] === 'cancel')).length;
  const refused = Object.values(NOW).filter((t) => t.some((e) => e[0] === 'spending' && e[1] === false)).length;
  check(ENDS, problems.length === 0 && cancelled >= 8 && refused >= 6, `${problems.slice(0, 3).join('; ')} (scenarios with a cancelled prompt ${cancelled}, with a refusal of the gate ${refused})`);
}

// ---- The order of the gates before every signature, per family and source.
const SENDS = [...KEY_SENDS, 'sendPasskeyCalls'];
const GATE_CALLS = new Set(['guard.run', 'getEndpoint', 'aaQuoteHasPrePromptEstimate', 'checkAaQuoteBeforeApproval', 'spendingGateForQuote', 'requireLocalAuth', 'afterDeviceApproval', 'signWith', ...KEY_OPENINGS, ...SENDS]);
const SLOT = WORLD_CONSTANTS.SLOT;
/** The family and source of a send, from its call. */
function familyOf(scenarioName, call) {
  const [, name, args] = call;
  if (name === 'sendEvm') return 'Ethereum, regular account';
  if (name === 'sendErc20') return 'token, regular account';
  if (name === 'sendNft') return 'NFT, regular account';
  if (name === 'sendUtxo') return args[1] === SLOT.btc ? 'Bitcoin' : args[1] === SLOT.doge ? 'Dogecoin' : 'Bitcoin signet';
  if (name === 'sendSol') return String(args[0]).includes('etwtrabz') ? 'Solana devnet' : 'Solana';
  const quote = args[name === 'sendAa' ? 2 : 1] ?? {};
  if (name === 'sendPasskeyCalls') return quote.token ? 'smart account, passkey, token' : 'smart account, passkey';
  if (quote.tokenGas) return scenarios()[scenarioName]?.world?.circle ? 'smart account, fee in USDC, no estimate before the prompt' : 'smart account, fee in USDC';
  const ownerKeySource = 'smart account, owner key';
  return quote.token ? `${ownerKeySource}, token` : ownerKeySource;
}
/** The gates between a send's final press and the send, as names ('step:<stage>', 'auth:<answer>', 'spending:<answer>' for those events). */
function gatesBefore(t, at) {
  let from = at;
  while (from > 0 && !(t[from][0] === 'press' && FINAL_PRESSES.includes(t[from][1]))) from -= 1;
  const out = [];
  for (const e of t.slice(from + 1, at + 1)) {
    if (e[0] === 'auth') out.push(`auth:${e[1]}`);
    else if (e[0] === 'spending') out.push(`spending:${e[1]}`);
    else if (e[0] === 'call' && e[1] === 'step') out.push(`step:${e[2][0]}`);
    else if (e[0] === 'call' && GATE_CALLS.has(e[1])) out.push(e[1]);
  }
  return out;
}
const AA_GATES = (first, key, send) => ['guard.run', 'getEndpoint', 'aaQuoteHasPrePromptEstimate', `step:${first}`, 'checkAaQuoteBeforeApproval', 'step:final', 'spendingGateForQuote', 'spending:true', ...(key ? ['requireLocalAuth', 'auth:ok', 'afterDeviceApproval', 'step:approved', 'signWith', 'readPhrase'] : []), send];
const EVM_GATES = (key, send) => ['getEndpoint', 'spendingGateForQuote', 'spending:true', 'requireLocalAuth', 'auth:ok', 'signWith', key, send];
const OTHER_GATES = (send) => ['getEndpoint', 'requireLocalAuth', 'auth:ok', 'signWith', 'readPhrase', send];
/** The gates every family and source passes, in order, from the final press to the send. */
const EXPECTED_GATES = {
  'Ethereum, regular account': EVM_GATES('readPhrase', 'sendEvm'),
  'Ethereum, imported key': EVM_GATES('importedKeyVault.read', 'sendEvm'),
  'token, regular account': EVM_GATES('readPhrase', 'sendErc20'),
  'NFT, regular account': EVM_GATES('readPhrase', 'sendNft'),
  Bitcoin: OTHER_GATES('sendUtxo'),
  'Bitcoin signet': OTHER_GATES('sendUtxo'),
  Dogecoin: OTHER_GATES('sendUtxo'),
  Solana: OTHER_GATES('sendSol'),
  'Solana devnet': OTHER_GATES('sendSol'),
  'smart account, owner key': AA_GATES('bundler', true, 'sendAa'),
  'smart account, owner key, token': AA_GATES('bundler', true, 'sendAa'),
  'smart account, fee in USDC': AA_GATES('bundler', true, 'sendAa'),
  'smart account, fee in USDC, no estimate before the prompt': AA_GATES('final', true, 'sendAa'),
  'smart account, passkey': AA_GATES('bundler', false, 'sendPasskeyCalls'),
  'smart account, passkey, token': AA_GATES('bundler', false, 'sendPasskeyCalls'),
};
/** Every send of `traces` by family: { family: [{ name, gates }] }. */
function sendsByFamily(traces) {
  const out = {};
  for (const [name, t] of Object.entries(traces)) {
    t.forEach((e, i) => {
      if (e[0] !== 'call' || !SENDS.includes(e[1])) return;
      const gates = gatesBefore(t, i);
      let family = familyOf(name, e);
      if (family === 'Ethereum, regular account' && gates.includes('importedKeyVault.read')) family = 'Ethereum, imported key';
      (out[family] ??= []).push({ name, gates });
    });
  }
  return out;
}
/** The sends of `traces` whose gates are not those of their family, as lines (for the families of `only`, or all). */
function gateProblems(traces, only = null) {
  const out = [];
  for (const [family, sends] of Object.entries(sendsByFamily(traces))) {
    if (only !== null && !only.includes(family)) continue;
    const want = EXPECTED_GATES[family];
    if (!want) {
      out.push(`a send of no known family: ${family} (${sends[0].name})`);
      continue;
    }
    for (const s of sends) if (json(s.gates) !== json(want)) out.push(`${s.name} (${family}): ${json(s.gates)}`);
  }
  for (const [name, t] of Object.entries(traces)) {
    const stopped = t.find((e) => e[0] === 'error');
    if (stopped) out.push(`${name}: did not run (${json(stopped).slice(0, 160)})`);
  }
  return out;
}
const BY_FAMILY = sendsByFamily(NOW);
for (const [family, want] of Object.entries(EXPECTED_GATES)) {
  const sends = BY_FAMILY[family] ?? [];
  const wrong = sends.filter((s) => json(s.gates) !== json(want));
  check(`GATE ORDER (${family}): in every scenario that sends (${sends.length}), from the final press to the send: ${want.join(' → ')}`,
    sends.length > 0 && wrong.length === 0, wrong.length > 0 ? `${wrong[0].name}: ${json(wrong[0].gates)}` : 'no scenario sends');
}
check('every send of every scenario is of a family above', Object.keys(BY_FAMILY).every((f) => Object.hasOwn(EXPECTED_GATES, f)), json(Object.keys(BY_FAMILY)));
/** The scenarios that send for a family. */
const scenariosOf = (...families) => [...new Set(families.flatMap((f) => (BY_FAMILY[f] ?? []).map((s) => s.name)))];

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
// 2. The helper's own rules, the world's values, and mutants of the screen's file
// ---------------------------------------------------------------------------

console.log("\ncheck-send-flow: 2. the helper's rules; the world's values kept apart; mutants of the screen's parts");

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
// The parts of the Send screen a mutant may be planted in: the screen's file (the layout, the state and the review)
// and the send step it calls.
const MUTANT_PARTS = [SCREEN_FILE, FLOW_FILE];
/**
 * The overlay of a mutant of the screen's parts: [[from, to], ...], each pair applied in the one part that holds its
 * anchor. Null with the reason when an anchor is found in no part, in more than one, or more than once in its part.
 * `planted` names the part of each pair, in order.
 */
function overlayOf(pairs) {
  const texts = Object.fromEntries(MUTANT_PARTS.map((rel) => [rel, readApp(rel)]));
  const planted = [];
  for (const [from, to] of pairs) {
    const holders = MUTANT_PARTS.filter((rel) => texts[rel].includes(from));
    if (holders.length !== 1) {
      return { overlay: null, planted, why: `mutant not built: anchor found in ${holders.length} parts (${holders.join(', ') || 'none'}): ${from.slice(0, 100)}` };
    }
    const { text, why } = applyPairs(holders[0], texts[holders[0]], [[from, to]]);
    if (text === null) return { overlay: null, planted, why };
    texts[holders[0]] = text;
    planted.push(holders[0]);
  }
  const overlay = Object.fromEntries(MUTANT_PARTS.filter((rel) => texts[rel] !== readApp(rel)).map((rel) => [rel, texts[rel]]));
  return { overlay, planted, why: '' };
}
/** The parts a mutant was planted in, by file name, for its line. */
const plantedText = (planted) => [...new Set(planted)].map((rel) => rel.split('/').pop()).join(' and ') || 'no part';
/** A mutant of the screen's parts, caught when a scenario of `names` differs from the record (a mutant that does not load is not a catch). */
async function screenMutant(what, pairs, names) {
  const { overlay, why, planted } = overlayOf(pairs);
  const name = `MUTANT (${what}) [planted in ${plantedText(planted)}] is caught by the record`;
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

check("the helper compiles the screen's own file and its send step, and no other", json(screenFilesLoaded()) === json([SCREEN_FILE, FLOW_FILE]), json(screenFilesLoaded()));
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

// ---- The key read moved before the device prompt, for every family and source (planted in send-flow.ts).
const PROMPT_AT = '  const auth = await requireLocalAuth(';
const EOA_SIGN_AT = '    const sent = await signWith(signChainId, quotedFrom, async (signer) => {';
const AA_SIGN_AT = "      const { userOpHash } = await signWith(route.params.chainId, quotedFrom, (signer) =>\n        sendAa(bundle, signer, quote, { kind: 'send', resend: resendFor(quote) }),\n      );";
const LATE_PROMPT = "{ const late = await requireLocalAuth('moved'); if (!late.ok) throw new Error(late.message); }";
// The chain ids a mutant's condition names, written into it as text (the flow file imports none of them).
const BTC = json(SLOT.btc);
const SIGNET = json(/export const BITCOIN_SIGNET_CAIP2 = '([^']+)';/.exec(readApp('src/config/defaults.ts'))?.[1] ?? 'not found');
/** The device prompt skipped for the family of `cond` and asked inside signWith (after the key) instead. */
const promptAfterKey = (cond, aa) => [
  [PROMPT_AT, `  const auth = (${cond}) ? { ok: true as const, gated: true } : await requireLocalAuth(`],
  aa
    ? [AA_SIGN_AT, `      const { userOpHash } = await signWith(route.params.chainId, quotedFrom, async (signer) => {\n        if (${cond}) ${LATE_PROMPT}\n        return sendAa(bundle, signer, quote, { kind: 'send', resend: resendFor(quote) });\n      });`]
    : [EOA_SIGN_AT, `${EOA_SIGN_AT}\n      if (${cond}) ${LATE_PROMPT}`],
];
async function keyMutant(what, pairs, families) {
  const { overlay, why, planted } = overlayOf(pairs);
  const name = `MUTANT (the key read moved before the device prompt: ${what}) [planted in ${plantedText(planted)}] fails "${NO_KEY.slice(0, 40)}…"`;
  if (overlay === null) {
    check(name, false, why);
    return;
  }
  const traces = await tracesOf(overlay);
  const problems = keyProblems(traces);
  // A mutant that does not load is not a catch.
  const loadError = problems.find((p) => p.includes('did not run (["error","load:'));
  // The mutant is caught in a scenario that sends for the family named, and in none that sends for another family
  // only (a scenario that never reaches a send, such as a cancelled prompt, belongs to no family's sends).
  const scenarioOf = (p) => p.slice(0, p.search(/: (event \d+|did not run)/));
  const own = new Set(scenariosOf(...families));
  const others = new Set(scenariosOf(...Object.keys(EXPECTED_GATES).filter((f) => !families.includes(f))));
  const hits = problems.filter((p) => own.has(scenarioOf(p)));
  const elsewhere = problems.filter((p) => others.has(scenarioOf(p)) && !own.has(scenarioOf(p)));
  check(name, hits.length > 0 && !loadError && elsewhere.length === 0, loadError ?? elsewhere[0] ?? (hits.length === 0 ? `not caught in a send of the family: ${problems[0] ?? 'no prompt or key out of order in any scenario'}` : hits[0]));
}
await keyMutant('Ethereum, regular account', promptAfterKey("quote.kind === 'evm' && activeAccount?.imported !== true", false), ['Ethereum, regular account']);
await keyMutant('Ethereum, imported key', promptAfterKey("quote.kind === 'evm' && activeAccount?.imported === true", false), ['Ethereum, imported key']);
await keyMutant('token, regular account', promptAfterKey("quote.kind === 'erc20'", false), ['token, regular account']);
await keyMutant('NFT, regular account', promptAfterKey("quote.kind === 'nft'", false), ['NFT, regular account']);
await keyMutant('Bitcoin', promptAfterKey(`quote.kind === 'utxo' && route.params.chainId === ${BTC} && endpoint?.network.chainId !== ${SIGNET}`, false), ['Bitcoin']);
await keyMutant('Bitcoin signet', promptAfterKey(`quote.kind === 'utxo' && endpoint?.network.chainId === ${SIGNET}`, false), ['Bitcoin signet']);
await keyMutant('Dogecoin', promptAfterKey(`quote.kind === 'utxo' && route.params.chainId !== ${BTC}`, false), ['Dogecoin']);
await keyMutant('Solana and Solana devnet', promptAfterKey("quote.kind === 'sol'", false), ['Solana', 'Solana devnet']);
await keyMutant('smart account, owner key', promptAfterKey("quote.kind === 'aa' && !quote.tokenGas && !quote.token", true), ['smart account, owner key']);
await keyMutant('smart account, owner key, token', promptAfterKey("quote.kind === 'aa' && !quote.tokenGas && quote.token !== undefined", true), ['smart account, owner key, token']);
await keyMutant('smart account, fee in USDC', promptAfterKey("quote.kind === 'aa' && quote.tokenGas !== undefined", true), ['smart account, fee in USDC', 'smart account, fee in USDC, no estimate before the prompt']);
const PASSKEY_SEND_AT = '      const { userOpHash, gasEstimateSource } = await sendPasskeyCalls(';
// The passkey's path reads no key at all: a key read put before its send (the platform prompt) is caught.
await keyMutant('smart account, passkey (a key read on the path that reads none)',
  [[PASSKEY_SEND_AT, `      await signWith(route.params.chainId, quotedFrom, async () => undefined);\n${PASSKEY_SEND_AT}`]],
  ['smart account, passkey', 'smart account, passkey, token']);

// ---- The gates moved or dropped, for every family and source, caught by the order of the gates (planted in send-flow.ts).
async function gateMutant(what, pairs, families) {
  const { overlay, why, planted } = overlayOf(pairs);
  const name = `MUTANT (${what}) [planted in ${plantedText(planted)}] fails the GATE ORDER of ${families.join(', ')}`;
  if (overlay === null) {
    check(name, false, why);
    return;
  }
  const names = scenariosOf(...families);
  const traces = await tracesOf(overlay, names);
  const problems = gateProblems(traces, families);
  // A mutant that does not load is not a catch; a run the mutant stops (a held call it no longer makes) is one.
  const loadError = problems.find((p) => p.includes('did not run (["error","load:'));
  check(name, names.length > 0 && problems.length > 0 && !loadError, loadError ?? problems[0] ?? 'every send passed its gates in order');
}
const SPENDING_AT = "  if (quote.kind === 'evm' || quote.kind === 'erc20' || quote.kind === 'nft' || quote.kind === 'aa') {";
const AUTH_REFUSED_AT = "  if (!auth.ok) {\n    Alert.alert(tx('Not sent'), auth.message);\n    return;\n  }";
const LATE_GATE = "{ const w = await spendingGateForQuote({ chain: evmChain.caip2, owner: quotedFrom, from: quotedFrom, quote, url: sendUrl, authenticateOverride: false }); if (!w) return; }";
/** The spending gate skipped for the family of `cond` and asked after the device prompt instead. */
const gateAfterPrompt = (cond) => [
  [SPENDING_AT, `  if (!(${cond}) && (quote.kind === 'evm' || quote.kind === 'erc20' || quote.kind === 'nft' || quote.kind === 'aa')) {`],
  [AUTH_REFUSED_AT, `${AUTH_REFUSED_AT}\n  if (${cond}) ${LATE_GATE}`],
];
await gateMutant('the spending gate moved after the device prompt: Ethereum', gateAfterPrompt("quote.kind === 'evm'"), ['Ethereum, regular account', 'Ethereum, imported key']);
await gateMutant('the spending gate moved after the device prompt: token', gateAfterPrompt("quote.kind === 'erc20'"), ['token, regular account']);
await gateMutant('the spending gate moved after the device prompt: NFT', gateAfterPrompt("quote.kind === 'nft'"), ['NFT, regular account']);
await gateMutant('the spending gate moved after the device prompt: smart account', gateAfterPrompt("quote.kind === 'aa'"), ['smart account, owner key', 'smart account, owner key, token', 'smart account, fee in USDC']);
await gateMutant("the spending gate dropped on the passkey's path", [[SPENDING_AT, "  if (!(quote.kind === 'aa' && quote.passkey) && (quote.kind === 'evm' || quote.kind === 'erc20' || quote.kind === 'nft' || quote.kind === 'aa')) {"]], ['smart account, passkey', 'smart account, passkey, token']);
await gateMutant('a spending gate given to Bitcoin, Dogecoin and Solana', [[SPENDING_AT, "  if (quote.kind === 'evm' || quote.kind === 'erc20' || quote.kind === 'nft' || quote.kind === 'aa' || quote.kind === 'utxo' || quote.kind === 'sol') {"]], ['Bitcoin', 'Bitcoin signet', 'Dogecoin', 'Solana', 'Solana devnet']);
const PROMPT_DROPPED = (cond) => [[PROMPT_AT, `  const auth = (${cond}) ? { ok: true as const, gated: true } : await requireLocalAuth(`]];
await gateMutant('the device prompt dropped: Bitcoin and Bitcoin signet', PROMPT_DROPPED(`quote.kind === 'utxo' && route.params.chainId === ${BTC}`), ['Bitcoin', 'Bitcoin signet']);
await gateMutant('the device prompt dropped: Dogecoin', PROMPT_DROPPED(`quote.kind === 'utxo' && route.params.chainId !== ${BTC}`), ['Dogecoin']);
await gateMutant('the device prompt dropped: Solana', PROMPT_DROPPED("quote.kind === 'sol'"), ['Solana', 'Solana devnet']);
await gateMutant('the device prompt dropped: Ethereum, token and NFT', PROMPT_DROPPED("quote.kind === 'evm' || quote.kind === 'erc20' || quote.kind === 'nft'"), ['Ethereum, regular account', 'Ethereum, imported key', 'token, regular account', 'NFT, regular account']);
await gateMutant('the device prompt dropped: smart account', PROMPT_DROPPED("quote.kind === 'aa'"), ['smart account, owner key', 'smart account, owner key, token', 'smart account, fee in USDC', 'smart account, fee in USDC, no estimate before the prompt']);
await gateMutant("a device prompt given to the passkey's path", [[PASSKEY_SEND_AT, `      await requireLocalAuth('passkey');\n${PASSKEY_SEND_AT}`]], ['smart account, passkey', 'smart account, passkey, token']);
const BUNDLER_AT = '    if (preBundle) {';
await gateMutant("the bundler's check dropped: smart account with the owner's key", [[BUNDLER_AT, '    if (preBundle && (quote.passkey || quote.tokenGas)) {']], ['smart account, owner key', 'smart account, owner key, token']);
await gateMutant("the bundler's check dropped: fee in USDC", [[BUNDLER_AT, '    if (preBundle && !quote.tokenGas) {']], ['smart account, fee in USDC', 'smart account, fee in USDC, no estimate before the prompt']);
await gateMutant("the bundler's check dropped: passkey", [[BUNDLER_AT, '    if (preBundle && !quote.passkey) {']], ['smart account, passkey', 'smart account, passkey, token']);
await gateMutant('the "approved" stage dropped: smart account', [["  if (quote.kind === 'aa') await afterDeviceApproval(step);", "  if (quote.kind === 'aa' && quote.tokenGas) await afterDeviceApproval(step);"]], ['smart account, owner key', 'smart account, owner key, token']);
await gateMutant('the endpoint read at the send dropped: every family', [['    currentUrl = (await getEndpoint(route.params.chainId))?.url ?? null;', '    currentUrl = quotedUrl;']], Object.keys(EXPECTED_GATES));
await gateMutant("the bundler's check after the spending gate: smart account", [
  [BUNDLER_AT, '    if (false) {'],
  ['    if (!withinLimits) return;\n  }', "    if (!withinLimits) return;\n  }\n  if (quote.kind === 'aa' && aaBundle.current) await checkAaQuoteBeforeApproval(aaBundle.current.bundler, quote);"],
], ['smart account, owner key', 'smart account, fee in USDC', 'smart account, passkey']);

// ---- A refusal not ending the send (planted in send-flow.ts).
{
  const { overlay, why, planted } = overlayOf([[AUTH_REFUSED_AT, "  if (!auth.ok) {\n    Alert.alert(tx('Not sent'), auth.message);\n  }"]]);
  const names = Object.keys(NOW).filter((n) => NOW[n].some((e) => e[0] === 'auth' && e[1] === 'cancel'));
  const problems = overlay === null ? [why] : endProblems(await tracesOf(overlay, names));
  check(`MUTANT (a cancelled device prompt not ending the send) [planted in ${plantedText(planted)}] fails "${ENDS.slice(0, 40)}…"`, overlay !== null && problems.length > 0, problems[0] ?? 'nothing followed the refusal');
}
{
  const { overlay, why, planted } = overlayOf([['    if (!withinLimits) return;', '    void withinLimits;']]);
  const names = Object.keys(NOW).filter((n) => NOW[n].some((e) => e[0] === 'spending' && e[1] === false));
  const problems = overlay === null ? [why] : endProblems(await tracesOf(overlay, names));
  check(`MUTANT (a refusal of the spending gate not ending the send) [planted in ${plantedText(planted)}] fails "${ENDS.slice(0, 40)}…"`, overlay !== null && problems.length > 0, problems[0] ?? 'nothing followed the refusal');
}

// ---- Mutants of the screen's steps caught by the record (each planted in the part that holds its anchor).
await screenMutant('the endpoint compared at the send dropped', [['  if (endpointChanged) {', '  if (false) {']],
  ['evm: the endpoint changed between the review and the send', 'btc: the endpoint changed between the review and the send', 'aa: the endpoint changed between the review and the send', 'passkey: the endpoint changed between the review and the send']);
// The send step receives the address the quote was prepared for and knows no other account: the mutant that signs
// with the active account's address is planted where the screen hands that address to the step.
const HANDED_FROM_AT = '        quotedFrom,\n        quotedUrl,\n        route,\n';
await screenMutant("the active account's address handed to the send step instead of the review's (regular account)", [[HANDED_FROM_AT, "        quotedFrom: quote?.kind === 'aa' ? quotedFrom : account.address,\n        quotedUrl,\n        route,\n"]],
  ['evm: the account changed between the review and the send', 'btc: the account changed between the review and the send']);
await screenMutant("the active account's address handed to the send step instead of the review's (smart account)", [[HANDED_FROM_AT, "        quotedFrom: quote?.kind === 'aa' ? account.address : quotedFrom,\n        quotedUrl,\n        route,\n"]],
  ['aa: the account changed between the review and the send']);
await screenMutant('a signet send signed for the slot (Bitcoin mainnet)', [["  const signChainId = quote.kind === 'utxo' ? utxoSignChainFor(route.params.chainId, endpoint?.network.chainId) : route.params.chainId;", '  const signChainId = route.params.chainId;']],
  ['signet: reviewed and sent with the signet key']);
await screenMutant("Solana's send not given the network of its endpoint", [['sendSol(sendUrl, signer, quote, endpoint?.network.chainId)', 'sendSol(sendUrl, signer, quote, undefined)']],
  ['sol: reviewed and sent', 'sol: devnet: reviewed and sent']);
await screenMutant("the quote's endpoint kept as the one asked first, not the one that answered", [['      setQuotedFrom(account.address);\n      setQuotedUrl(quoteUrl);', '      setQuotedFrom(account.address);\n      setQuotedUrl(start.url);']],
  ['evm: the quote failed over to another endpoint, chosen at the send too, sent through it', 'evm: the quote failed over to another endpoint, the first one chosen again at the send']);
await screenMutant('the minimum-fee rehearsal not used up after its send', [['    consumeMinimumFeeRehearsal(quote);', '    void quote;']], ['evm: the minimum-fee rehearsal armed, sent and used up']);
await screenMutant("the NFT gallery's cache not cleared after a send", [['      invalidateNftCache(activeAccount.index, evmChain.caip2);', '      void activeAccount;']], ['nft: a single NFT reviewed and sent']);
await screenMutant('the "Send again" pin not used up by the owner\'s send', [['      // The "Send again" pin is used up by this send.\n      setResendPinParam(null);', '']],
  ['"Send again" of a dropped operation: pinned and used up']);
await screenMutant('the charge above the approved limit treated as any failure', [["    if (quote.kind === 'aa' && quote.tokenGas && e instanceof TokenGasChargeAboveLimitError) {", '    if (false) {']],
  ['usdc fee: the charge rose above the approved limit']);
await screenMutant('a broadcast with no answer kept on the confirm', [["    if (quote.kind === 'aa' || isBroadcastOutcomeUnknown(e)) {", "    if (quote.kind === 'aa') {"]],
  ['evm: the broadcast gets no answer in time, back to the form', 'btc: the broadcast gets no answer in time']);
await screenMutant("the bundler's refusal not followed by a new review", [['        void onReview();\n        return;', '        return;']],
  ['aa: the bundler check refuses before the prompt, quoted again', 'passkey: the bundler check refuses before the prompt']);
await screenMutant("the passkey's own prompt not counted as the spending gate's authentication", [["      authenticateOverride: quote.kind === 'aa' && quote.passkey === true,", '      authenticateOverride: false,']],
  ['passkey: switched on, reviewed, sent (no device prompt, no key)']);
await screenMutant("the passkey's accepted spend not recorded", [['      void recordAcceptedSpend({', '      void ({']], ['passkey: switched on, reviewed, sent (no device prompt, no key)']);
await screenMutant("the receipt's wait shortened", [['      void waitForAaReceipt(bundle, userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }).then(\n        ({ raw, summary }) => {', '      void waitForAaReceipt(bundle, userOpHash, { timeoutMs: 60_000, pollMs: 3_000 }).then(\n        ({ raw, summary }) => {']],
  ['aa: the switch, the address, reviewed, sent, the receipt found']);
await screenMutant("the NFT's prompt not naming the item", [['        item: nftParams?.name ??', '        item: undefined ??']], ['nft: a single NFT reviewed and sent']);
await screenMutant("the smart account's prompt in the slot's symbol", [['        ? sendApprovalPromptTitle(quote, evmChain.displaySymbol, nativeDecimals)', "        ? sendApprovalPromptTitle(quote, 'ETH', nativeDecimals)"]],
  ['aa: the switch, the address, reviewed, sent, the receipt found']);
await screenMutant('the network of the endpoint not compared at the review', [['    if (fresh.network.chainId !== network?.chainId) {', '    if (false) {']], ['evm: the network changed under the form, then reviewed']);
await screenMutant("the name's answer at the review not compared", [["        if (recheck.kind !== 'same') {", '        if (false) {']], ['name: changed at the review', 'name: refused at the review']);
await screenMutant("a payment request for a token kept on the coin's screen", [['    if (wantedToken !== (tokenId ?? null)) {', '    if (false) {']], ["request: pasted for a token replaces the screen with the token's"]);
await screenMutant('the recipient validated for the slot instead of Bitcoin signet', [['  const recipientChainId = bitcoinSignetNetworkFor(route.params.chainId, bitcoinSignet)?.chainId ?? route.params.chainId;', '  const recipientChainId = route.params.chainId;']],
  ['signet: refused: a mainnet address', 'signet: reviewed and sent with the signet key']);
await screenMutant('a Max figure not passed to the quote', [['            fromMax,\n            // What Max reserved', '            fromMax: false,\n            // What Max reserved']], ['evm: Max, lowered at the review']);
await screenMutant("the endpoint's late answer applied after a network change", [['        if (!cancelled) setEndpoint(e ?? null);', '        setEndpoint(e ?? null);']], ['late: the endpoint of the old network after a network change']);
await screenMutant("the smart-account address of another key shown", [['  const aaAddressView = aaAddressState && aaAddressState.key === aaAddressKey ? aaAddressState : null;', '  const aaAddressView = aaAddressState;']],
  ['late: the smart-account address after a network change, the new one not yet read']);
await screenMutant('the confirm\'s From row naming the active account instead of the quoted address', [['        <Row label="From account" value={fromName} sub={quotedFrom} theme={theme} />\n        <ImportedKeyNotice show={activeAccount?.imported === true} />\n        <Row label="To" value={quote.to} mono theme={theme} />\n        <RecipientContactNotice match={contactMatchFor(quote.to)} address={quote.to} />\n        {renderNameNote(quote.to)}\n        <Row\n          label="Amount"\n          value={`${exact(quote.amount, decimals)} ${symbol}`}', '        <Row label="From account" value={fromName} sub={account.address} theme={theme} />\n        <ImportedKeyNotice show={activeAccount?.imported === true} />\n        <Row label="To" value={quote.to} mono theme={theme} />\n        <RecipientContactNotice match={contactMatchFor(quote.to)} address={quote.to} />\n        {renderNameNote(quote.to)}\n        <Row\n          label="Amount"\n          value={`${exact(quote.amount, decimals)} ${symbol}`}']],
  ['evm: the account changed between the review and the send']);

// ---- The send step opens no key: it loads nothing at run time (planted in send-flow.ts).
{
  const NATIVE = /^(react-native|@react-native-async-storage\/async-storage|expo-secure-store|expo-local-authentication)(\/|$)/;
  // The files that hold or can open a key: the key vault, its keys, the device prompt's module, the imported-key
  // code and the wallet provider (WalletContext.tsx and the hooks it is composed of, wallet-provider-source.mjs).
  const KEY_FILES = ['src/wallet/storage.ts', 'src/wallet/store-keys.ts', 'src/wallet/biometric.ts', 'src/wallet/imported-keys.ts', ...WALLET_PROVIDER_FILES];
  // Loading send-flow.ts loads nothing: its import closure (every file it imports at run time, and every file those
  // import) is the file itself, with no package. Its type imports are erased; every function it calls, the wallet's
  // signWith among them, is handed in by the screen.
  const closureOf = (q) => q.importClosure(FLOW_FILE);
  const loadsNothing = (c) => json(c.files) === json([FLOW_FILE]) && c.packages.length === 0 && c.dynamic.length === 0 && c.unresolved.length === 0;
  const c = closureOf(appSource);
  check('send-flow.ts opens no key: its import closure is the file itself, with no package, no dynamic load, and none of the key vault, its keys, the device prompt, the imported-key code or the wallet provider',
    loadsNothing(c) && !c.files.some((f) => KEY_FILES.includes(f)), json(c));
  /** A mutant of the closure: caught when the row above fails and the closure holds what the mutant brought in. */
  const closureMutant = (what, overlay, brought) => {
    const m = closureOf(appSource.withOverlay(overlay));
    check(`MUTANT (${what}) [planted in send-flow.ts] fails the row "send-flow.ts opens no key"`, !loadsNothing(m) && brought(m), json(m));
  };
  closureMutant('storage.ts imported by a new file that send-flow.ts imports', {
    'src/screens/send/moved-call-mutant.ts': "import { readPhrase } from '../../wallet/storage';\nexport const moved = readPhrase;\n",
    [FLOW_FILE]: appSource.withCallInjected(FLOW_FILE, null, { importLine: "import { moved } from './moved-call-mutant';", statement: 'void moved;' }),
  }, (m) => m.files.includes('src/wallet/storage.ts'));
  closureMutant('send-flow.ts importing the imported-key code', {
    [FLOW_FILE]: appSource.withCallInjected(FLOW_FILE, null, { importLine: "import { importedKeyBytes } from '../../wallet/imported-keys';", statement: 'void importedKeyBytes;' }),
  }, (m) => m.files.includes('src/wallet/imported-keys.ts'));
  closureMutant("send-flow.ts importing the wallet provider", {
    [FLOW_FILE]: appSource.withCallInjected(FLOW_FILE, null, { importLine: "import { useWallet } from '../../wallet/WalletContext';", statement: 'void useWallet;' }),
  }, (m) => m.files.includes('src/wallet/WalletContext.tsx'));
  closureMutant('send-flow.ts importing the device prompt by value', {
    [FLOW_FILE]: appSource.withCallInjected(FLOW_FILE, null, { importLine: "import { requireLocalAuth as prompt } from '../../wallet/biometric';", statement: 'void prompt;' }),
  }, (m) => m.files.includes('src/wallet/biometric.ts'));
  closureMutant('send-flow.ts importing react-native', { [FLOW_FILE]: `import { Alert as NativeAlert } from 'react-native';\nvoid NativeAlert;\n${readApp(FLOW_FILE)}` },
    (m) => m.packages.some((p) => NATIVE.test(p.module)));
}

console.log(`\ncheck-send-flow: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
