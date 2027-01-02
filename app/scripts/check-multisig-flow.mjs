// Entirely OFFLINE: the Multisig screen's flow, held to a record of what the
// screen did before its flow was separated from its layout.
//
// The screen creates a multi-signature account, adds one from another phone's
// record, builds an operation as a signing request for the co-signers,
// collects their approvals, and submits it with this wallet's account as the
// submitter; as a co-signer it reviews someone else's request and approves
// it. Only two steps sign: the submission and the co-signer's approval, each
// through a gated step of wallet/multisig.ts that asks the device prompt
// first and calls the wallet's signWith (which opens the key) only once the
// prompt is approved. The flow (the phase type, the transitions and each step
// that has an effect) lives in src/screens/multisig/multisig-flow.ts, plain
// TypeScript that receives every effect it uses;
// src/screens/multisig/useMultisigFlow.ts binds it to React state and supplies
// the real effects; src/screens/MultisigScreen.tsx lays the views out.
//
//   0. The rules of the helper's stand-in React and loader, on which the
//      record rests (flow-trace-probe.mjs). When one does not hold, the rest
//      of this suite is not run.
//   1. The record (fixtures/multisig-trace-before.json): the screen run under
//      Node by multisig-trace.mjs (the Multisig screen's table on
//      flow-trace.mjs; see the headers of both), scenario by scenario, from
//      the tree before the flow was separated. Every scenario of the current
//      tree must give the same trace: every call of the multisig store, the
//      node, the bundler's quote, the gated steps, the device prompt, the
//      wallet's signWith and the opening of a key, the file picker and the
//      alerts, in order and with its arguments; every state set, in order and
//      with its value; the headers and buttons of the view after each step,
//      the renders it took, and what the view draws (every element and its
//      props, the bytes of every request, record and approval among them).
//      Then, by behaviour, in every scenario: no device prompt before the
//      final press, no signWith before the device prompt of that press, and
//      no key opened outside signWith; the honesty lines on every phase; and
//      today's behaviour where the account or the network changes between a
//      review and its approval, recorded as it is (see the rows named
//      TODAY'S BEHAVIOUR).
//   2. The helper's own rules, the world's values kept apart, the one
//      presenter, and mutants of the screen's files caught by the record:
//      every guard that decides whether a late answer is applied, every
//      branch of the error wording, every value the screen hands to the hook
//      and the steps, the device prompt moved after signWith, dropped, or
//      signWith called at a review, the two paths handed in place of one
//      another, the threshold compared wrongly by one, and the account and
//      network of a review handed where those of the moment are.
//   3. Each step function of multisig-flow.ts run with recording fakes whose
//      confusable arguments have distinct values, with planted mutants of
//      multisig-flow.ts, each caught by a named line.
//   4. The order of the gates in wallet/multisig.ts (submitMultisigWithGate
//      and cosignWithGate) and in the stand-ins of multisig-trace.mjs that
//      take their place, held to be the same, with mutants of both texts; and
//      multisig-flow.ts loads nothing and reaches nothing of React Native,
//      AsyncStorage, the key vault, the device prompt or the signer, with
//      mutants.
//
// A mutant that cannot be built is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-multisig-flow.mjs
//
// The record was taken from the tree before the flow was separated with
//
//   node scripts/check-multisig-flow.mjs --record
//
// which refuses a tree that has src/screens/multisig/multisig-flow.ts, and a
// scenario that does not give the same trace twice. It is not brought up to
// date from a later tree: a change of what the screen does is a change of the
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
import { MULTISIG_WORLD_RULE, WORLD_CONSTANTS, runScenario, scenarios, screenFilesLoaded, withListIds } from './multisig-trace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'multisig-trace-before.json');
const FLOW_FILE = 'src/screens/multisig/multisig-flow.ts';
const HOOK_FILE = 'src/screens/multisig/useMultisigFlow.ts';
const SCREEN_FILE = 'src/screens/MultisigScreen.tsx';
const MODULE_FILE = 'src/wallet/multisig.ts';
const TRACER_FILE = join(HERE, 'multisig-trace.mjs');
const json = (v) => JSON.stringify(v);
const readApp = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');
const jsonBig = (v) => JSON.stringify(v ?? null, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x instanceof Uint8Array ? `bytes:${Buffer.from(x).toString('hex')}` : x));

/** The traces of every scenario of a tree (with `overlay` texts in place of files). */
async function tracesOf(overlay = null) {
  const out = {};
  for (const [name, scenario] of Object.entries(scenarios())) out[name] = await runScenario(scenario, { overlay });
  return out;
}

if (process.argv.includes('--record')) {
  if (existsSync(join(APP_ROOT, FLOW_FILE))) {
    console.error(`refused: this tree has ${FLOW_FILE}; the record is taken only from the tree before the flow was separated`);
    process.exit(1);
  }
  const traces = await tracesOf();
  const broken = Object.entries(traces).filter(([, t]) => t.some((e) => e[0] === 'error' || e[0] === 'unhandled rejection'));
  if (broken.length > 0) {
    console.error(`refused: ${broken.length} scenario(s) could not be run: ${broken.map(([name, t]) => `${name}: ${json(t.find((e) => e[0] === 'error' || e[0] === 'unhandled rejection'))}`).join('; ')}`);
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

console.log("check-multisig-flow: 0. the rules of the helper's stand-in React and loader, on which the record rests");
const RULES = await probeRows(FLOW_TRACE);
for (const [name, ok, detail] of RULES) check(`the helper's rule: ${name}`, ok, detail);
if (RULES.some(([, ok]) => !ok)) {
  check('the record is compared only through a helper that keeps the rules above', false, 'the rest of this suite was not run');
  console.log(`\ncheck-multisig-flow: ${passed} passed, ${failed} failed`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 1. The record
// ---------------------------------------------------------------------------

console.log('\ncheck-multisig-flow: 1. every scenario as recorded before the flow was separated; no key before the device prompt; the honesty lines on every phase');
const RECORD = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')).scenarios;
const NOW = await tracesOf();
check('the record and the scenarios name the same scenarios', json(Object.keys(RECORD)) === json(Object.keys(NOW)),
  `record ${Object.keys(RECORD).length}, scenarios ${Object.keys(NOW).length}`);
for (const [name, want] of Object.entries(RECORD)) {
  const got = NOW[name] ?? [];
  check(`as recorded: ${name}`, firstDifference(want, got) === '', firstDifference(want, got));
}
{
  // The names of the exported files take their day from the clock (wallet/multisig.ts multisigExportFileName, a Date made
  // without arguments). The table's clock answers it (multisig-trace.mjs withClock), so the record holds the day of that
  // clock and the suite passes on every day, not only on the day the record was taken.
  const clockDay = new Date(WORLD_CONSTANTS.NOW_MS).toISOString().slice(0, 10);
  const named = [...readFileSync(FIXTURE_FILE, 'utf8').matchAll(/shiba-multisig-[a-z]+_[a-z0-9-]+_0x[0-9a-fA-F]{4}-[0-9a-fA-F]{4}_(\d{4}-\d{2}-\d{2})\.json/g)].map((m) => m[1]);
  const otherDays = [...new Set(named.filter((d) => d !== clockDay))];
  check(`the record's exported files are named for the day of the table's clock (${clockDay}) and for no other day`, named.length > 0 && otherDays.length === 0,
    `${named.length} names, other days ${json(otherDays)}`);
  // One scenario that exports a file, run with the machine's clock forty days on: the trace is the record's.
  const name = Object.keys(RECORD).find((n) => json(RECORD[n]).includes(`_${clockDay}.json`));
  const MachineDate = Date;
  const shift = 40 * 24 * 3600 * 1000;
  class LaterDate extends MachineDate {
    constructor(...args) {
      if (args.length === 0) super(MachineDate.now() + shift);
      else super(...args);
    }
    static now() {
      return MachineDate.now() + shift;
    }
  }
  let later = null;
  globalThis.Date = LaterDate;
  try {
    later = name === undefined ? null : await runScenario(scenarios()[name]);
  } finally {
    globalThis.Date = MachineDate;
  }
  check('a scenario that exports a file gives its recorded trace when the machine\'s clock is forty days on', later !== null && firstDifference(RECORD[name], later) === '',
    later === null ? 'no scenario of the record exports a file' : firstDifference(RECORD[name], later));
  check('…and the machine\'s clock is put back afterwards', Date === MachineDate && Math.abs(Date.now() - new Date().getTime()) < 5000);
}
{
  const unhandled = Object.entries(RECORD).filter(([, t]) => t.some((e) => e[0] === 'unhandled rejection' || e[0] === 'error')).map(([name]) => name);
  check('the record holds no unhandled rejection and no scenario that did not run', unhandled.length === 0, json(unhandled));
}
{
  // The drawn elements' React keys are held under `listId` (multisig-trace.mjs withListIds), whole.
  const given = [['Text', { key: '0:0xab:submitted' }, { accessibilityRole: 'header' }, 'History'], ['View', { key: 'a prop named key', x: 1 }], ['Card']];
  const want = [['Text', { listId: '0:0xab:submitted' }, { accessibilityRole: 'header' }, 'History'], ['View', { key: 'a prop named key', x: 1 }], ['Card']];
  const renamed = (f) => json(f(given)) === json(want);
  check('withListIds: an element\'s key is held as { listId }, whole; props and texts as they are', renamed(withListIds));
  check('…mutant caught: the key left under its own name', !renamed((d) => d));
  check('…mutant caught: the key shortened', !renamed((d) => withListIds(d).map((e) => e.map((p, i) => (i === 1 && p?.listId ? { listId: p.listId.slice(0, 6) } : p)))));
  /** The drawn elements of `traces` that hold their React key under `key`, and how many hold the request id whole as a listId. */
  const listIdProblems = (traces) => {
    let keyed = 0;
    let whole = 0;
    for (const t of Object.values(traces)) for (const e of t) if (e[0] === 'drawn') for (const el of e[1]) {
      const head = el[1];
      if (head && typeof head === 'object' && Object.keys(head).length === 1 && Object.hasOwn(head, 'key')) keyed += 1;
      if (typeof head?.listId === 'string' && head.listId.includes(WORLD_CONSTANTS.REQUEST_ID)) whole += 1;
    }
    return keyed === 0 && whole > 0 ? '' : `under "key" ${keyed}, the request id whole in a listId ${whole}`;
  };
  check('the record and every run hold the drawn keys as listId, the request id whole (no 32-byte value after the word "key" for the secret scan)',
    listIdProblems(RECORD) === '' && listIdProblems(NOW) === '', `${listIdProblems(RECORD)} / ${listIdProblems(NOW)}`);
  const asDrawnOfWrites = Object.fromEntries(Object.entries(NOW).map(([n, t]) => [n, t.map((e) => (e[0] === 'drawn' ? ['drawn', e[1].map((el) => el.map((p, i) => (i === 1 && p?.listId !== undefined ? { key: p.listId } : p)))] : e))]));
  check('…mutant caught: the runs drawn as drawnOf writes them (the field named key)', listIdProblems(asDrawnOfWrites) !== '');
}

// No key before the device prompt, held by behaviour over every scenario.
const FINAL_PRESSES = ['Approve and submit', 'Approve as co-signer'];
const KEY_OPENINGS = ['readPhrase', 'importedKeyVault.read'];
/**
 * The scenarios of `traces` in which a device prompt comes before the final
 * press, signWith comes without a device prompt after the latest final press,
 * a key is opened outside a signWith of that press, or the run stopped; as
 * lines.
 */
function keyProblems(traces) {
  const out = [];
  for (const [name, t] of Object.entries(traces)) {
    const stopped = t.find((e) => e[0] === 'error');
    if (stopped) out.push(`${name}: did not run (${json(stopped).slice(0, 160)})`);
    let pressed = false;
    let prompted = false;
    let signing = false;
    t.forEach((e, i) => {
      if (e[0] === 'press' && FINAL_PRESSES.includes(e[1])) {
        pressed = true;
        prompted = false;
        signing = false;
      }
      if (e[0] !== 'call') return;
      if (e[1] === 'requireLocalAuth') {
        if (!pressed) out.push(`${name}: event ${i}: the device prompt before the final press`);
        prompted = true;
      }
      if (e[1] === 'signWith') {
        if (!pressed || !prompted) out.push(`${name}: event ${i}: signWith ${pressed ? 'without the device prompt of the final press' : 'before the final press'}`);
        signing = true;
      }
      if (KEY_OPENINGS.includes(e[1]) && !signing) out.push(`${name}: event ${i}: ${e[1]} outside signWith`);
    });
  }
  return out;
}
const NO_KEY = 'NO KEY BEFORE THE DEVICE PROMPT: in every scenario of every path (create, the request, the approvals, the quote, the submission, import, the co-signer\'s review and approval), no device prompt before the final press ("Approve and submit" or "Approve as co-signer"), no signWith before the device prompt of that press, no key opened (the phrase or an imported key) outside that signWith, and every scenario ran (an import of the key vault, which has no stand-in, stops every run)';
{
  const problems = keyProblems(NOW);
  const signed = Object.values(NOW).filter((t) => t.some((e) => e[0] === 'call' && e[1] === 'signWith')).length;
  const opened = Object.values(NOW).filter((t) => t.some((e) => e[0] === 'call' && KEY_OPENINGS.includes(e[1]))).length;
  check(NO_KEY, problems.length === 0 && signed >= 15 && opened >= 15, `${problems.slice(0, 3).join('; ')} (scenarios that call signWith ${signed}, that open a key ${opened})`);
}

/** The events of a trace without the drawings, from the first event that matches `from`. */
const eventsFrom = (t, from) => {
  const plain = t.filter((e) => e[0] !== 'drawn');
  const i = plain.findIndex(from);
  return i < 0 ? [] : plain.slice(i);
};
/** Whether `want` (predicates) appear in `events` in that order, each after the one before. */
const inOrder = (events, want) => {
  let i = 0;
  for (const e of events) if (i < want.length && want[i](e)) i += 1;
  return i === want.length;
};
const isCall = (name, test = () => true) => (e) => e[0] === 'call' && e[1] === name && test(e[2]);
const isSet = (name, test = () => true) => (e) => e[0] === 'set' && e[1] === name && test(e[2]);
const isPress = (title) => (e) => e[0] === 'press' && e[1] === title;
const isView = (test) => (e) => e[0] === 'view' && test(e[1]);
const ACCOUNT_CHANGED = 'The active account changed after this was prepared, so nothing was signed. Review it again from the account you want to use.';
{
  // Today's behaviour, recorded and unchanged: the account is not compared with the one of the review before the
  // device prompt; the prompt is asked, the phrase is opened, and only the derivation of the key refuses.
  const name = 'submit: the account changed to Account 2 between the confirm and Approve';
  const after = eventsFrom(NOW[name] ?? [], (e) => e[0] === 'wallet');
  const ok = inOrder(after, [
    isPress('Approve and submit'),
    isCall('requireLocalAuth'),
    isCall('afterDeviceApproval'),
    isSet('phase', (v) => v === 'sending'),
    isCall('signWith'),
    isCall('readPhrase'),
    isSet('submission', (v) => v === null),
    isSet('error', (v) => v === ACCOUNT_CHANGED),
    isSet('phase', (v) => v === 'collect'),
    isView((v) => v.headers.some((h) => h.startsWith('Collect approvals'))),
  ]);
  check(`TODAY'S BEHAVIOUR (the account changed before the submission's final press; recorded, not changed): "${name}" shows the device prompt, then the phrase opened, then the refusal of the key's derivation, then the collect view with the refusal`, ok,
    json(after.map((e) => e.slice(0, 2)).slice(0, 30)));
}
{
  const name = 'cosign: the account changed to Account 2 between the review and Approve';
  const after = eventsFrom(NOW[name] ?? [], (e) => e[0] === 'wallet');
  const ok = inOrder(after, [
    isPress('Approve as co-signer'),
    isCall('requireLocalAuth'),
    isCall('signWith'),
    isCall('readPhrase'),
    isSet('error', (v) => v === ACCOUNT_CHANGED),
    isSet('busy', (v) => v === false),
    isView((v) => v.headers.includes('Review before you approve')),
  ]) && !after.some(isCall('approveMultisigAsCosigner'));
  check(`TODAY'S BEHAVIOUR (the account changed before the co-signer's final press; recorded, not changed): "${name}" shows the device prompt, then the phrase opened, then the refusal, and the review stays on view with the refusal; nothing approved`, ok,
    json(after.map((e) => e.slice(0, 2)).slice(0, 30)));
}
{
  // Today's behaviour, recorded and unchanged: the co-signer's approval is made for the network of the review, not
  // compared with the network of the moment.
  const name = 'cosign: the network changed between the review and Approve';
  const after = eventsFrom(NOW[name] ?? [], (e) => e[0] === 'wallet');
  const moved = after[0]?.[1]?.prefs?.chain;
  const ok = typeof moved === 'string' && moved !== 'eip155:11155111' && inOrder(after, [
    isPress('Approve as co-signer'),
    isCall('cosignWithGate'),
    isCall('assertFeatureAllowed', (a) => a[1] === 'eip155:11155111'),
    isCall('requireLocalAuth'),
    isCall('signWith'),
    isCall('approveMultisigAsCosigner'),
    isSet('phase', (v) => v === 'cosign-done'),
  ]);
  check(`TODAY'S BEHAVIOUR (the network changed before the co-signer's final press; recorded, not changed): "${name}" approves the request for the review's network (Ethereum Sepolia) while ${moved ?? '(no change found)'} is active`, ok,
    json(after.map((e) => e.slice(0, 2)).slice(0, 30)));
}

// The honesty lines on every phase.
const PHASES = ['list', 'create', 'create-review', 'detail', 'send-form', 'collect', 'confirm', 'sending', 'progress', 'import', 'import-review', 'cosign-input', 'cosign-review', 'cosign-done'];
const WITH_ACCOUNT = new Set(['create-review', 'detail', 'send-form', 'collect', 'confirm', 'sending', 'progress', 'import-review', 'cosign-review', 'cosign-done']);
/** Per phase: [views drawn, views whose last element is the one honesty element, views whose honesty names an account]. */
function honestyByPhase(traces) {
  const out = Object.fromEntries(PHASES.map((p) => [p, [0, 0, 0]]));
  for (const t of Object.values(traces)) {
    let phase = 'list';
    for (const e of t) {
      if (e[0] === 'set' && e[1] === 'phase') phase = e[2];
      if (e[0] !== 'drawn' || !out[phase]) continue;
      const els = e[1];
      const honest = els.filter((x) => x[0] === 'MultisigHonesty');
      out[phase][0] += 1;
      if (honest.length === 1 && els[els.length - 1][0] === 'MultisigHonesty') out[phase][1] += 1;
      if (honest.length === 1 && honest[0][1]?.config && honest[0][1]?.localSigner) out[phase][2] += 1;
    }
  }
  return out;
}
const HONESTY = honestyByPhase(NOW);
for (const p of PHASES) {
  const [drawn, last, named] = HONESTY[p];
  check(`the honesty lines on the phase "${p}": every view drawn draws them once, last${WITH_ACCOUNT.has(p) ? ', naming the multisig and its signer' : ''} (${drawn} views)`,
    drawn > 0 && last === drawn && (!WITH_ACCOUNT.has(p) || named > 0), `drawn ${drawn}, once and last ${last}, naming an account ${named}`);
}

// ---------------------------------------------------------------------------
// 2. The helper's own rules, the world's values, and mutants of the screen's files
// ---------------------------------------------------------------------------

console.log("\ncheck-multisig-flow: 2. the helper's rules; the world's values kept apart; the presenter; mutants of the screen's files caught by the record");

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

/** A mutant the record cannot see, named for why: no scenario of `names` differs. */
async function notSeen(label, edits, names) {
  const { overlay, why } = overlayOf(edits);
  const diffs = overlay === null ? [why] : await differing(overlay, names);
  check(label, overlay !== null && diffs.length === 0, diffs[0] ?? '');
}

check("the helper compiles the screen's own files and no other: the screen, its hook and its flow",
  json(screenFilesLoaded().sort()) === json([SCREEN_FILE, FLOW_FILE, HOOK_FILE].sort()), json(screenFilesLoaded()));
{
  /** The first event of a scenario run with `line` put first in the hook's file. */
  const firstEventWith = async (line) => (await runScenario(scenarios()['list: no multisig on this network'], { overlay: { [HOOK_FILE]: `${line}\n${readApp(HOOK_FILE)}` } }))[0];
  const noStandIn = await firstEventWith("import { readPhrase } from '../../wallet/storage';");
  check('the helper refuses an import it has no stand-in for (the key vault, imported by the hook)',
    noStandIn[0] === 'error' && /no stand-in for the module src\/wallet\/storage\.ts/.test(noStandIn[1]), json(noStandIn));
  const noName = await firstEventWith("import { notAFunctionOfMultisig } from '../../wallet/multisig';");
  check('the helper refuses a name its stand-in does not have', noName[0] === 'error' && /has no notAFunctionOfMultisig/.test(noName[1]), json(noName));
  const nowhere = await firstEventWith("import { x } from '../../wallet/no-such-module';");
  check('the helper refuses an import that does not resolve', nowhere[0] === 'error' && /does not resolve/.test(nowhere[1]), json(nowhere));
}
{
  // The values of the world that a step could pass in place of one another (the submitter, the other accounts of
  // this wallet, the co-signers, the stranger, the imported key, the multisig, the recipient, USDC; the node and the
  // bundler; the networks and the key's id; the amounts) are distinct in every world the scenarios make, so a swap of
  // one for another shows in the record.
  const problems = scenarioConfusableProblems(MULTISIG_WORLD_RULE, scenarios());
  check("the world's confusable values are distinct in every scenario (MULTISIG_WORLD_RULE)", problems.length === 0, problems.slice(0, 5).join('; '));
}
{
  // React Native renders a state set made after an await on a later task, so two sets with only microtasks between
  // them land in one render, and a task between them gives two. The steps of the flow add awaits between a call and
  // the sets that follow it; the record holds the render counts, so a task would show and a microtask does not.
  const DONE = 'cosign: the request pasted, reviewed, approved, Done';
  const SETS = '      setCosignPayload(outcome.payload);\n      setPhase(AFTER.cosign.approved);';
  const withHop = (hop) => applyPairs(HOOK_FILE, readApp(HOOK_FILE), [[SETS, SETS.replace('\n      setPhase(', `\n      await ${hop};\n      setPhase(`)]]).text;
  const micro = withHop('Promise.resolve()');
  const macro = withHop('new Promise((r) => setImmediate(r))');
  const microDiffs = micro === null ? ['mutant not built'] : await differing({ [HOOK_FILE]: micro }, [DONE]);
  check("the helper's rule: a set after one more microtask lands in the same render (no difference)", microDiffs.length === 0, microDiffs[0]);
  const macroDiffs = macro === null ? [] : await differing({ [HOOK_FILE]: macro }, [DONE]);
  check("the helper's rule: a set after another task is another render (a difference)", macroDiffs.length > 0, macro === null ? 'mutant not built' : 'no difference');
}

// The key: a mutant that asks the device prompt after signWith, drops it, or calls signWith at a review fails the
// line above, named, over every scenario.
async function keyMutant(what, edits, { stopsEveryRun = false } = {}) {
  const name = `MUTANT (${what}) fails "${NO_KEY.slice(0, 40)}…"`;
  const { overlay, why } = overlayOf(edits);
  if (overlay === null) {
    check(name, false, why);
    return;
  }
  const problems = keyProblems(await tracesOf(overlay));
  const loadError = problems.find((p) => p.includes('did not run'));
  // The key vault has no stand-in: a file of the screen that imports it stops every run, which is the catch.
  if (stopsEveryRun) check(name, problems.length > 0 && problems.every((p) => /did not run.*no stand-in for the module src\/wallet\/storage\.ts/.test(p)), problems.find((p) => !/did not run/.test(p)) ?? problems[0] ?? 'every scenario ran');
  else check(name, problems.length > 0 && !loadError, loadError ?? problems[0] ?? 'no prompt or key out of order in any scenario');
}
const SUBMIT_AUTH = '      const auth = await requireLocalAuth(title);';
const SUBMIT_CALL = '      { record: selected, op, submission, requireAuth: requireLocalAuthAfterChecks, signWith },';
const COSIGN_CALL = '    const outcome = await cosign({ review: cosignReview, requireAuth: requireLocalAuth, signWith }, { cosignWithGate });';
await keyMutant("the submission's device prompt moved after signWith (into its callback)", {
  [HOOK_FILE]: [[SUBMIT_AUTH, '      const auth = { ok: true as const, gated: true };'],
    [SUBMIT_CALL, "      { record: selected, op, submission, requireAuth: requireLocalAuthAfterChecks, signWith: (c, e, use) => signWith(c, e, async (s) => { await requireLocalAuth(title0); return use(s); }) },"],
    ['  const onSubmit = async (step: PrePromptStep) => {', "  const title0 = 'Approve';\n  const onSubmit = async (step: PrePromptStep) => {"]],
});
await keyMutant("the co-signer's device prompt moved after signWith (into its callback)", {
  [HOOK_FILE]: [[COSIGN_CALL, "    const outcome = await cosign({ review: cosignReview, requireAuth: async () => ({ ok: true as const, gated: true }), signWith: (c, e, use) => signWith(c, e, async (s) => { await requireLocalAuth('Approve'); return use(s); }) }, { cosignWithGate });"]],
});
await keyMutant("the submission's device prompt dropped", { [HOOK_FILE]: [[SUBMIT_AUTH, '      const auth = { ok: true as const, gated: true };']] });
await keyMutant("the co-signer's device prompt dropped", {
  [HOOK_FILE]: [[COSIGN_CALL, '    const outcome = await cosign({ review: cosignReview, requireAuth: async () => ({ ok: true as const, gated: true }), signWith }, { cosignWithGate });']],
});
await keyMutant('signWith called at "Review and submit" (the review), before the quote', {
  [HOOK_FILE]: [['    const outcome = await quoteSubmission(', '    await signWith(EVM_CHAIN_ID, selected.localSigner, async () => undefined);\n    const outcome = await quoteSubmission(']],
});
await keyMutant("signWith called at the co-signer's review", {
  [HOOK_FILE]: [['  const onReviewCosign = (text: string) => {\n    try {\n      reviewCosign(text);', "  const onReviewCosign = (text: string) => {\n    void signWith(EVM_CHAIN_ID, phraseSigner ?? '', async () => undefined).catch(() => undefined);\n    try {\n      reviewCosign(text);"]],
});
await keyMutant('the hook reading the key vault', {
  [HOOK_FILE]: [["import { t, translateIn, tx } from '../../i18n/index';", "import { t, translateIn, tx } from '../../i18n/index';\nimport { readPhrase } from '../../wallet/storage';\nvoid readPhrase;"]],
}, { stopsEveryRun: true });

const BINDER_LINE = '  } = bindMultisigActions(flow, { present: (title, detail) => Alert.alert(title, detail) });';
{
  // Every message the flow presents goes through the one presenter the screen hands over: the screen's presenter is
  // marked, every scenario is run, and every alert must carry the mark, except the two dialogs with buttons that the
  // screen asks itself (the discard of an operation being collected, and the removal).
  const MARKED = '  } = bindMultisigActions(flow, { present: (title, detail) => Alert.alert(`‹presented› ${title}`, detail) });';
  const DIALOGS = ['Start a new operation?', 'Remove this multisig from this wallet?'];
  const presenterProblems = async (overlay) => {
    const out = [];
    let presented = 0;
    for (const [name, t] of Object.entries(await tracesOf(overlay))) {
      if (t.some((e) => e[0] === 'error')) out.push(`${name}: did not run`);
      for (const e of t) {
        if (e[0] !== 'call' || e[1] !== 'Alert.alert') continue;
        if (String(e[2][0]).startsWith('‹presented› ')) presented += 1;
        else if (!(DIALOGS.includes(e[2][0]) && e[2].length === 3)) out.push(`${name}: ${json(e[2]).slice(0, 120)}`);
      }
    }
    return { out, presented };
  };
  const marked = applyPairs(SCREEN_FILE, readApp(SCREEN_FILE), [[BINDER_LINE, MARKED]]);
  const alerts = Object.values(RECORD).flat().filter((e) => e[0] === 'call' && e[1] === 'Alert.alert' && e[2].length === 2).length;
  const { out: problems, presented } = marked.text === null ? { out: [marked.why], presented: 0 } : await presenterProblems({ [SCREEN_FILE]: marked.text });
  check(`every message the flow presents goes through the one presenter the screen hands over (${alerts} messages in the record, ${presented} through it); the screen asks only its two dialogs with buttons`,
    alerts >= 3 && presented === alerts && problems.length === 0, problems.slice(0, 3).join('; '));
  const screenAlerts = (readApp(SCREEN_FILE).match(/Alert\.alert\(/g) ?? []).length;
  check('the screen calls Alert.alert in three places (the presenter and the two dialogs with buttons), and the hook and the flow not at all',
    screenAlerts === 3 && !/\bAlert\b/.test(readApp(HOOK_FILE)) && !/\bAlert\b/.test(readApp(FLOW_FILE)), `screen ${screenAlerts}`);
  const bypass = applyPairs(HOOK_FILE, readApp(HOOK_FILE), [
    ["import { useCallback, useEffect, useMemo, useState } from 'react';", "import { useCallback, useEffect, useMemo, useState } from 'react';\nimport { Alert } from 'react-native';"],
    ["      present(tx('Not sent'), outcome.error.message);", "      Alert.alert(tx('Not sent'), outcome.error.message);"],
  ]);
  const found = bypass.text === null ? { out: [bypass.why] } : await presenterProblems({ [SCREEN_FILE]: marked.text, [HOOK_FILE]: bypass.text });
  check('MUTANT (the hook presenting a message itself, past the presenter) is caught', bypass.text !== null && found.out.length > 0 && !found.out.some((f) => f.endsWith('did not run')), found.out[0] ?? 'every alert went through the presenter');
}

// (a) Every guard that decides whether a late answer is applied to what is shown now.
await screenMutant('the guard dropped: the deployments read on focus after the screen was left', { [FLOW_FILE]: [['  if (!node || !isActive()) return;', '  if (!node) return;']] },
  ['list: left while the lists are read: no deployment read']);
await screenMutant('the guard dropped: the lists read again after a deployment was found once the screen was left', { [FLOW_FILE]: [['  if (changed.length > 0 && isActive()) await reload();', '  if (changed.length > 0) await reload();']] },
  ['list: a deployment found after the screen was left: the lists not read again']);
await screenMutant('the focus never marked left (the cleanup does nothing)', { [HOOK_FILE]: [['      return () => {\n        active = false;\n      };', '      return () => undefined;']] },
  ['list: left while the lists are read: no deployment read', 'list: a deployment found after the screen was left: the lists not read again']);
await notSeen("UNREACHABLE FROM THE SCREEN (a receipt applied to another operation's progress): no receipt scenario differs, since the progress view shows one operation and a new one is submitted only after it is left (its progress cleared); section 3 holds the guard",
  { [FLOW_FILE]: [['  if (!(prev && prev.userOpHash === userOpHash)) return prev;', '  if (!prev) return prev;']] },
  Object.keys(RECORD).filter((n) => /receipt/.test(n)));
await notSeen("UNREACHABLE FROM THE SCREEN (the last quote of another operation used for the funding figure): no scenario differs, since no scenario quotes one operation and is refused for another's funding; section 3 holds the comparison",
  { [FLOW_FILE]: [['  const last = lastQuote && lastQuote.recordId === record.id && lastQuote.requestId === op.requestId ? lastQuote : null;', '  const last = lastQuote;']] },
  Object.keys(RECORD).filter((n) => /AA21|funding/.test(n)));

// (b) Every branch of the error wording.
await screenMutant("a failure's sentence worded as the error's text with its name", { [HOOK_FILE]: [['  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));', '  const fail = (e: unknown) => setError(String(e));']] },
  ['create: the review refused (threshold 1)', 'send: the store cannot be written', 'create: the network check reports problems at Create']);
await screenMutant("a refused record's sentence not made a sentence", { [HOOK_FILE]: [['  const onReviewImport = (text: string) => {\n    try {\n      reviewImport(text);\n    } catch (e) {\n      setError(asSentence(e instanceof Error ? e.message : String(e)));', '  const onReviewImport = (text: string) => {\n    try {\n      reviewImport(text);\n    } catch (e) {\n      setError(e instanceof Error ? e.message : String(e));']] },
  ['import: a reader refusal that does not end a sentence']);
await screenMutant("a refused request's sentence not made a sentence", { [HOOK_FILE]: [['  const onReviewCosign = (text: string) => {\n    try {\n      reviewCosign(text);\n    } catch (e) {\n      setError(asSentence(e instanceof Error ? e.message : String(e)));', '  const onReviewCosign = (text: string) => {\n    try {\n      reviewCosign(text);\n    } catch (e) {\n      setError(e instanceof Error ? e.message : String(e));']] },
  ['cosign: a reader refusal that does not end a sentence']);
await screenMutant("a scan's failure not made a sentence", { [HOOK_FILE]: [['  const scanError = (message: string) => setError(asSentence(message));', '  const scanError = (message: string) => setError(message);']] },
  ['collect: a scan that fails', 'import: a scan that fails', 'cosign: a scan that fails']);
await screenMutant("a chain read's failure shown without its error", { [HOOK_FILE]: [["      failed: (e) => setChainNote(t('multisig.detail.chainReadFailed', { error: e instanceof Error ? e.message : String(e) })),", "      failed: () => setChainNote(t('multisig.detail.chainReadFailed', { error: '' })),"]] },
  ['detail: the account cannot be read on-chain']);
await screenMutant("the lists' failure on focus shown without its sentence", { [HOOK_FILE]: [['        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));', "        .catch(() => setError(''));"]] },
  ['list: the list cannot be listed (its read rejects)', 'list: the deployment refresh rejects']);
await screenMutant('a cancelled device prompt at submission worded as a failure', { [HOOK_FILE]: [['    if (outcome.error instanceof MultisigAuthCancelledError) {\n      present(', '    if (false) {\n      present(']] },
  ['submit: the device prompt cancelled']);
await screenMutant("a submission's failure presented as a cancelled prompt", { [HOOK_FILE]: [['    if (outcome.error instanceof MultisigAuthCancelledError) {\n      present(', '    if (outcome.error instanceof Error) {\n      present(']] },
  ['submit: the send fails']);
await screenMutant('a cancelled submission titled as a cancelled approval', { [HOOK_FILE]: [["      present(tx('Not sent'), outcome.error.message);", "      present(tx('Not approved'), outcome.error.message);"]] },
  ['submit: the device prompt cancelled']);
await screenMutant("a cancelled co-signer's prompt worded as a failure", { [HOOK_FILE]: [['    } else if (outcome.error instanceof MultisigAuthCancelledError) {', '    } else if (false) {']] },
  ['cosign: the device prompt cancelled']);
await screenMutant("a co-signer's failure presented as a cancelled prompt", { [HOOK_FILE]: [['    } else if (outcome.error instanceof MultisigAuthCancelledError) {', '    } else if (outcome.error instanceof Error) {']] },
  ['cosign: the device prompt throws']);
await screenMutant("a submission's failure worded without the funding figures", { [HOOK_FILE]: [['    setError(await errorText(outcome.error));\n    setPhase(AFTER.submit.failed);', '    setError(outcome.error instanceof Error ? outcome.error.message : String(outcome.error));\n    setPhase(AFTER.submit.failed);']] },
  ['submit: the send is refused for funding (AA21)']);
await screenMutant("a quote's failure worded without the funding figures", { [HOOK_FILE]: [['      setError(await errorText(outcome.error));\n    }\n    setBusy(false);', '      setError(outcome.error instanceof Error ? outcome.error.message : String(outcome.error));\n    }\n    setBusy(false);']] },
  ['collect: the quote is refused for funding (AA21)']);
await screenMutant('the funding figures worded without the funds read now', { [FLOW_FILE]: [['  const current = node ? await effects.readMultisigFunds(node, record.address) : null;', '  const current = null;']] },
  ['collect: the quote is refused for funding (AA21)']);
await notSeen("UNREACHABLE FROM THE SCREEN (the error wording with no multisig or operation on view): no scenario differs, since the quote and the submission are offered only with both; section 3 holds the branch",
  { [FLOW_FILE]: [['  if (!record || !op) return e instanceof Error ? e.message : String(e);', '  if (!record || !op) return String(e);']] },
  Object.keys(RECORD).filter((n) => /^(collect|submit|closed): /.test(n)));
await screenMutant("a record of another network refused without naming its network", { [HOOK_FILE]: [["      setError(t('multisig.import.otherChain', { chainId: outcome.chainId }));", "      setError(t('multisig.import.otherChain', { chainId: chain }));"]] },
  ['import: a record for another network']);
await screenMutant("a refused file's sentence not shown", { [HOOK_FILE]: [["    if (outcome.kind === 'refused') setError(outcome.message);", '    void outcome;']] },
  ['collect: a file that cannot be read', 'import: a file that is not one record']);
await screenMutant("a recipient's refusal worded as the generic one", { [HOOK_FILE]: [["    if (calls.kind === 'invalid-recipient') {\n      setError(calls.error);", "    if (calls.kind === 'invalid-recipient') {\n      setError('Invalid recipient.');"]] },
  ['send: a recipient that is not an address']);
await notSeen("UNREACHABLE FROM THE SCREEN (the refusal of a create without a recovery-phrase signer, worded in English whatever the language): no create scenario differs, since Review is disabled without such a signer; section 3 holds the branch",
  { [HOOK_FILE]: [["      setError(translateIn('en', 'multisig.phraseSignerOnly'));", "      setError(t('multisig.phraseSignerOnly'));"]] },
  Object.keys(RECORD).filter((n) => /^create: /.test(n)));
await screenMutant("the endpoint's failure shown without its sentence", { [HOOK_FILE]: [['      (e: unknown) => setSetupError(e instanceof Error ? e.message : String(e)),', "      () => setSetupError(''),"]] },
  ['list: the endpoint cannot be read']);

// (c) Every value the screen hands to the hook and to the steps, each handed another value of its type.
const HOOK_INPUT = '  const flow = useMultisigFlow({ chain, nativeSymbol, phraseSigner, ownAccounts, signWith });';
const handed = (to) => ({ [SCREEN_FILE]: [[HOOK_INPUT, to]] });
await screenMutant("the hook handed the key's id as the network", handed('  const flow = useMultisigFlow({ chain: EVM_CHAIN_ID, nativeSymbol, phraseSigner, ownAccounts, signWith });'),
  ['list: one multisig, its funds read']);
await screenMutant("the hook handed the network's label as its coin", handed('  const flow = useMultisigFlow({ chain, nativeSymbol: evmChain.label, phraseSigner, ownAccounts, signWith });'),
  ['send: the coin, the request built, then the collect view']);
await screenMutant('the hook handed the active address whatever its kind as the signer', handed('  const flow = useMultisigFlow({ chain, nativeSymbol, phraseSigner: activeAddress, ownAccounts, signWith });'),
  ['cosign: an imported key active']);
await screenMutant("the hook handed only the phrase's accounts", handed("  const flow = useMultisigFlow({ chain, nativeSymbol, phraseSigner, ownAccounts: ownAccounts.filter((a) => a.kind === 'phrase'), signWith });"),
  ['cosign: an imported key active', 'create: a co-signer that is another account of this wallet is warned about', 'import: the record pasted, checked and added']);
await screenMutant('the hook handed a signWith that signs for the active address whatever it is asked', handed('  const flow = useMultisigFlow({ chain, nativeSymbol, phraseSigner, ownAccounts, signWith: (c, e, use) => signWith(c, activeAddress ?? e, use) });'),
  ['cosign: the account is in this wallet too', 'submit: the account changed to Account 2 between the confirm and Approve']);
await screenMutant('the title set after the flow\'s reads (the title effect moved below the hook)', { [SCREEN_FILE]: [["  useEffect(() => {\n    navigation.setOptions({ title: t('readiness.multisig.title') });\n  }, [navigation]);\n\n", ''], [HOOK_INPUT, `${HOOK_INPUT}\n  useEffect(() => {\n    navigation.setOptions({ title: t('readiness.multisig.title') });\n  }, [navigation]);`]] },
  ['list: no multisig on this network']);
const binder = (to) => ({ [SCREEN_FILE]: [[BINDER_LINE, to]] });
await screenMutant('the steps handed a presenter that shows nothing', binder('  } = bindMultisigActions(flow, { present: () => undefined });'), ['submit: the device prompt cancelled']);
await screenMutant('the steps handed a presenter with the title and the detail swapped', binder('  } = bindMultisigActions(flow, { present: (title, detail) => Alert.alert(detail, title) });'),
  ['cosign: the device prompt cancelled', 'detail: remove, the pending list cannot be read']);

// The two paths handed in place of one another, and a stale review.
await screenMutant('a record file read as a signing request (the co-signer\'s reader handed to import)', { [SCREEN_FILE]: [['onPress={() => void pickInto(reviewImport)}', 'onPress={() => void pickInto(reviewCosign)}']] },
  ['import: the record from a file']);
await screenMutant('a request file read as an account record (the import reader handed to the co-signer)', { [SCREEN_FILE]: [['onPress={() => void pickInto(reviewCosign)}', 'onPress={() => void pickInto(reviewImport)}']] },
  ['cosign: the request from a file']);
await screenMutant("a scanned record read as a signing request", { [SCREEN_FILE]: [['          onComplete={onReviewImport}', '          onComplete={onReviewCosign}']] }, ['import: the record scanned']);
await screenMutant("a scanned request read as an account record", { [SCREEN_FILE]: [['          onComplete={onReviewCosign}', '          onComplete={onReviewImport}']] }, ['cosign: the request scanned']);
await screenMutant("the co-signer's review handed no multisig records of this wallet", { [HOOK_FILE]: [['{ activeChain: chain, activeAddress: phraseSigner, ownAccounts, records, nativeSymbol, tokens }', '{ activeChain: chain, activeAddress: phraseSigner, ownAccounts, records: [], nativeSymbol, tokens }']] },
  ['cosign: the account is in this wallet too']);
await screenMutant("the co-signer's Done keeping the review", { [HOOK_FILE]: [["    setCosignInput('');\n    setCosignReview(null);", "    setCosignInput('');"]] },
  ['cosign: the request pasted, reviewed, approved, Done']);
await screenMutant("Back from the confirm keeping the quote's submission", { [HOOK_FILE]: [['  const confirmBack = () => {\n    setSubmission(null);', '  const confirmBack = () => {']] },
  ['submit: Back from the confirm']);
await screenMutant('a failed submission keeping its submission', { [HOOK_FILE]: [["    if (outcome.kind === 'submitted') return;\n    setSubmission(null);", "    if (outcome.kind === 'submitted') return;"]] },
  ['submit: the send fails']);
await screenMutant('a new operation opened on the old one being collected (the collecting operation not looked up)', { [FLOW_FILE]: [["  return record.operations.find((o) => o.status === 'collecting') ?? null;", '  return null;']] },
  ['detail: an operation collecting: Continue']);
await screenMutant('a new operation started over one being collected without asking', { [FLOW_FILE]: [["  return record.operations.some((o) => o.status === 'collecting');", '  return false;']] },
  ['detail: New operation with one collecting: the dialog, Cancel']);

// The threshold compared wrongly by one.
await screenMutant('"Review and submit" offered one approval short (the threshold compared wrongly by one)', { [SCREEN_FILE]: [['disabled={!p.ready || readiness !== null || !nodeUrl}', 'disabled={p.weight + 1 < p.threshold || readiness !== null || !nodeUrl}']] },
  ['collect: one approval short: Review and submit is disabled']);

// The account and the network of a review handed where those of the moment are.
await screenMutant("import compared with the record's own network instead of the network of the moment", { [HOOK_FILE]: [['{ parsed: importParsed, chain, node, ownAccounts }', '{ parsed: importParsed, chain: importParsed.chain, node, ownAccounts }']] },
  ['import: the network changed between the review and Add']);
await screenMutant("create stored for the signer of the review instead of the account of the moment", { [HOOK_FILE]: [['    const outcome = await create({ reviewed, phraseSigner, node, chain, name: nameInput }', "    const outcome = await create({ reviewed, phraseSigner: reviewed.config.signers.find((s) => s.address.toLowerCase() !== (phraseSigner ?? '').toLowerCase())?.address ?? phraseSigner, node, chain, name: nameInput }"]] },
  ['create: the form, reviewed and created, then the detail']);
await screenMutant("the co-signer's review made for the key's id instead of the network of the moment", { [HOOK_FILE]: [['{ activeChain: chain, activeAddress: phraseSigner,', '{ activeChain: EVM_CHAIN_ID, activeAddress: phraseSigner,']] },
  ['cosign: the request scanned']);

// The order of the device prompt's stages, each moved, caught by the record.
await screenMutant("the spinner shown before the device prompt is approved", { [HOOK_FILE]: [["      step('final');\n      const auth = await requireLocalAuth(title);", "      step('final');\n      setPhase(AFTER.submit.approved);\n      const auth = await requireLocalAuth(title);"]] },
  ['submit: the device prompt cancelled']);
await screenMutant("the 'final' stage reported after the device prompt", { [HOOK_FILE]: [["      step('final');\n      const auth = await requireLocalAuth(title);", "      const auth = await requireLocalAuth(title);\n      step('final');"]] },
  ['submit: the confirm, approved, the receipt found, Back to the multisig']);
await screenMutant("the 'approved' line not drawn before signing (the stage after the device approval dropped)", { [HOOK_FILE]: [['        await afterDeviceApproval(step);\n', '']] },
  ['submit: the confirm, approved, the receipt found, Back to the multisig']);
await screenMutant('"Approve and submit" outside the pre-prompt guard (a second tap starts a second submission)', { [HOOK_FILE]: [['  const onSubmitTap = () => void prePrompt.guard.run((step) => onSubmit(step));', "  const onSubmitTap = () => void onSubmit(() => undefined);"]] },
  ['submit: the confirm, approved, the receipt found, Back to the multisig']);
await screenMutant('the network check dropped at Create', { [FLOW_FILE]: [['    await checkNetwork(node, chain, effects, checked);\n    const record = await effects.createMultisigRecord(', '    const record = await effects.createMultisigRecord(']] },
  ['create: the network check reports problems at Create']);
await screenMutant('the network check of an import made after the record is stored', { [FLOW_FILE]: [['    await checkNetwork(node, chain, effects, checked);\n    const record = await effects.importMultisigRecord(parsed, ownAccounts);', '    const record = await effects.importMultisigRecord(parsed, ownAccounts);\n    await checkNetwork(node, chain, effects, checked);']] },
  ['import: the network check reports problems']);
await screenMutant('the approval stored before it is checked', { [FLOW_FILE]: [['  const { op: next } = effects.addMultisigApproval(record, op, text);\n  await effects.saveMultisigOperation(record.id, next);', '  await effects.saveMultisigOperation(record.id, op);\n  const { op: next } = effects.addMultisigApproval(record, op, text);\n  await effects.saveMultisigOperation(record.id, next);']] },
  ['collect: refused: a signature from an address that is not a signer']);

// ---------------------------------------------------------------------------
// 3. Each step of multisig-flow.ts with recording fakes
// ---------------------------------------------------------------------------

console.log('\ncheck-multisig-flow: 3. each step of multisig-flow.ts with recording fakes; mutants of multisig-flow.ts');

// A rejection that nothing handles, from a step run with fakes (a mutant that lets one escape, say), fails the row
// of that step instead of stopping the suite.
const UNHANDLED = [];
process.on('unhandledRejection', (e) => UNHANDLED.push(e));

// Distinct values for every argument a step could pass in place of another. The networks: the active one, the id the
// wallet's EVM key is kept under, and the network an imported record names. The accounts: this wallet's signer of the
// moment, the multisig, the recipient as typed and as checked, USDC, a co-signer. The endpoints: the node's and the
// bundler's.
const CHAIN = 'eip155:11155111';
const KEY_CHAIN = 'eip155:1';
const RECORD_CHAIN = 'eip155:84532';
const SIGNER = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94';
const MULTISIG = '0xca9308c34e40FeEd75FF979E0c060b8860b1b33c';
const OTHER_MULTISIG = '0x2546BcD3c84621e976D8185a91A922aE77ECEc30';
const TYPED = '  typed recipient  ';
const NORMALIZED = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const NODE_URL = 'https://node.example/rpc';
const BUNDLER_URL = 'https://bundler.example/rpc';
const REQUEST_ID = `0x${'9e'.repeat(32)}`;
const OTHER_REQUEST = `0x${'4d'.repeat(32)}`;
const OP_HASH = `0x${'0e'.repeat(32)}`;
const TX_HASH = `0x${'7a'.repeat(32)}`;
const NODE = Object.freeze({ tag: 'node' });
const OP = Object.freeze({ tag: 'op', requestId: REQUEST_ID, status: 'collecting', deploys: true });
const NEXT_OP = Object.freeze({ tag: 'next op', requestId: REQUEST_ID, status: 'collecting', deploys: true });
const DONE_OP = Object.freeze({ tag: 'done op', requestId: OTHER_REQUEST, status: 'submitted', deploys: false });
const FAKE_RECORD = Object.freeze({ tag: 'record', id: 7, address: MULTISIG, chain: CHAIN, localSigner: SIGNER, operations: Object.freeze([DONE_OP, OP]) });
const RECORD_AGAIN = Object.freeze({ ...FAKE_RECORD, tag: 'record read again' });
const OTHER_RECORD = Object.freeze({ tag: 'other record', id: 9, address: OTHER_MULTISIG, chain: CHAIN, localSigner: SIGNER, operations: Object.freeze([DONE_OP]) });
const LIST = Object.freeze([FAKE_RECORD, OTHER_RECORD]);
const COSIGNED = Object.freeze([Object.freeze({ tag: 'cosigned entry' })]);
const FUNDS = Object.freeze({ [MULTISIG]: Object.freeze({ tag: 'funds of the multisig' }), [OTHER_MULTISIG]: Object.freeze({ tag: 'funds of the other' }) });
const CONFIG = Object.freeze({ tag: 'config' });
const CHECKED = Object.freeze({ ok: true, config: CONFIG, warnings: Object.freeze([]) });
const OWN = Object.freeze([Object.freeze({ name: 'Account 1', address: SIGNER, kind: 'phrase' })]);
const COSIGNERS = Object.freeze([Object.freeze({ address: OTHER_MULTISIG, weight: '3' })]);
const FORM = Object.freeze({ localWeight: '4', cosigners: COSIGNERS, threshold: '5' });
const PARSED = Object.freeze({ tag: 'parsed', chain: CHAIN, facts: Object.freeze({ chainId: '11155111' }) });
const PARSED_ELSEWHERE = Object.freeze({ tag: 'parsed elsewhere', chain: RECORD_CHAIN, facts: Object.freeze({ chainId: '84532' }) });
const TOKEN = Object.freeze({ assetId: `erc20:${USDC}`, contract: USDC, symbol: 'USDC', decimals: 6 });
const TOKENS = Object.freeze([TOKEN]);
const CALLS = Object.freeze([Object.freeze({ tag: 'token calls' })]);
const BUNDLE = Object.freeze({ tag: 'bundle' });
const QUOTE = Object.freeze({ tag: 'quote', fee: 900n, amount: 1_000n });
const SUBMISSION = Object.freeze({ bundle: BUNDLE, quote: QUOTE });
const AA_CONFIG = Object.freeze({ tag: 'aaConfig', bundlerUrl: BUNDLER_URL });
const SUMMARY = Object.freeze({ success: false, txHash: TX_HASH });
const REVIEW = Object.freeze({ tag: 'review' });
const PAYLOAD = 'the approval payload';
const PICKED = Object.freeze({ text: 'the file text', name: 'request.json' });
const PENDING = Object.freeze({ tag: 'pending outcome' });
const FAILURE = Object.freeze({ title: 'Pending list not updated', body: 'the body' });
const SEEN = Object.freeze({ recordId: 7, requestId: REQUEST_ID, fee: 1n, amount: 2n });

/**
 * A recording run of one step: every effect records [name, ...arguments] in
 * `log` and answers from `answers` (a value, an Error to throw, or a function
 * of the arguments). The callbacks a step reports through record their name
 * too. requireAuth and signWith record if they are ever called (no step calls
 * them: it hands them on).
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
    listMultisigRecords: fx('listMultisigRecords', LIST),
    listMultisigCosignerApprovals: fx('listMultisigCosignerApprovals', COSIGNED),
    readMultisigFunds: fx('readMultisigFunds', (_n, address) => FUNDS[address]),
    refreshMultisigListDeployments: fx('refreshMultisigListDeployments', [MULTISIG]),
    refreshMultisigDeployment: fx('refreshMultisigDeployment', { note: 'the chain note' }),
    buildMultisigConfig: syncFx('buildMultisigConfig', CHECKED),
    checkMultisigNetwork: fx('checkMultisigNetwork', []),
    recordMultisigNetworkCheck: syncFx('recordMultisigNetworkCheck', undefined),
    createMultisigRecord: fx('createMultisigRecord', FAKE_RECORD),
    importMultisigRecord: fx('importMultisigRecord', FAKE_RECORD),
    validateRecipient: syncFx('validateRecipient', { ok: true, normalized: NORMALIZED }),
    parseUnits: syncFx('parseUnits', (text, decimals) => BigInt(text.length * 100 + decimals)),
    aaErc20TransferCalls: syncFx('aaErc20TransferCalls', CALLS),
    keyChain: KEY_CHAIN,
    prepareMultisigRequest: fx('prepareMultisigRequest', NEXT_OP),
    addMultisigApproval: syncFx('addMultisigApproval', { op: NEXT_OP }),
    saveMultisigOperation: fx('saveMultisigOperation', undefined),
    getAaConfig: fx('getAaConfig', AA_CONFIG),
    prepareMultisigSubmission: fx('prepareMultisigSubmission', SUBMISSION),
    multisigSubmitErrorText: syncFx('multisigSubmitErrorText', 'the worded error'),
    submitMultisigWithGate: fx('submitMultisigWithGate', { userOpHash: OP_HASH }),
    waitForAaReceipt: fx('waitForAaReceipt', { summary: SUMMARY }),
    recordMultisigOutcome: fx('recordMultisigOutcome', undefined),
    cosignWithGate: fx('cosignWithGate', { payload: PAYLOAD, approval: {}, recorded: true }),
    pickRecordFile: fx('pickRecordFile', PICKED),
    multisigFileText: syncFx('multisigFileText', 'the text of the file'),
    multisigFileRefusal: syncFx('multisigFileRefusal', (e) => `refused: ${e.message}`),
    removeMultisigRecord: fx('removeMultisigRecord', PENDING),
    removalPendingFailure: syncFx('removalPendingFailure', FAILURE),
  };
  const cb = (name, value) => (...args) => {
    log.push([name, ...args]);
    return value;
  };
  const reload = async () => {
    log.push(['reload']);
    return answer('reload', LIST, []);
  };
  const requireAuth = async (...args) => {
    log.push(['requireAuth', ...args]);
    return { ok: true };
  };
  const signWith = async (...args) => {
    log.push(['signWith', ...args]);
    return undefined;
  };
  const names = () => log.map((e) => e[0]);
  const call = (name) => log.find((e) => e[0] === name);
  const calls = (name) => log.filter((e) => e[0] === name);
  return { log, effects, cb, reload, requireAuth, signWith, names, call, calls };
}

const flowsTo = (f, list) => json(f.names()) === json(list);
const same = (a, b) => jsonBig(a) === jsonBig(b);
/** A settled tick: every microtask and the next task. */
const settled = () => new Promise((r) => setImmediate(r));

const R = {
  table: 'the phase table: the list\'s three ways in; Back from each view to the one before it; a record opened to its detail; the create review; a new operation to the send form, Continue and Back from the confirm to the collect view, the request built to it; the quote to the confirm; the submission to the spinner once the prompt is approved, to the progress view once sent, back to the collect view when cancelled or failed; import and the co-signer\'s review to their reviews; the approval to its view; Done and the removal to the list',
  pure: 'the collecting operation of a record (none when none collects); a new operation discards one only when one collects; a record read again found by its id, else the one held',
  receipt: 'the receipt: applied only to the progress of the same operation; found gives its success and transaction, the end of the wait a time-out; no progress stays none',
  lists: "the lists: this network's records read and shown, then the co-signer's approvals read for this network and shown, then each record's funds read on the node by its address and shown; the records returned; without a node no funds are read or shown",
  focus: 'on focus: without a node, or once the screen is left, nothing is read; otherwise the deployments read on the node for the list, and the lists read again only when one changed and the screen is still on view',
  chainNote: "the chain note: without a node nothing is read; the record's account read on the node, then the note shown, then the lists read again; a read that fails is reported with its error",
  reviewCreate: "create's review: without a recovery-phrase signer nothing is built; the config built for the signer of the moment with the form's weight, co-signers and threshold, against this wallet's accounts; a refusal returned with its sentence",
  network: 'the network check: made on the node for the network of the moment, recorded for that network with its problems, then reported; the problems thrown as one sentence',
  create: "create: the network check, then the record stored for the network of the moment with the reviewed config, the signer of the moment and the name, then the lists read again; a network with problems or a store that fails stores or reads nothing more; a read that fails after the store is a failure",
  importRecord: "import: a record of another network refused with its own network's id before anything is read; otherwise the network check, then the record stored against this wallet's accounts, then the lists read again; problems store nothing",
  calls: "the request's calls: the recipient checked under the key's id first (a refusal reads no amount); the coin's amount read with 18 decimals to the checked recipient with no data; a token's transfer of its contract to the checked recipient with its decimals; a token not tracked refused with its sentence; an amount that does not parse refused",
  build: "the request: prepared for the record, the calls, the node, the coin's name and the tokens, then the lists read again; a failure reads nothing more",
  approval: 'an approval: checked for the record and its operation from the text, then the operation it gives stored under the record\'s id and returned; a refusal stores nothing',
  quote: "the quote: the smart-account settings read for the network of the moment, then the submission prepared for the record and its operation through the node's and the bundler's endpoints; the last quote seen for that record and request; no bundler is refused with its sentence and nothing is prepared",
  errorText: "the error wording: with no record or operation on view, the error's own sentence; otherwise the funds read on the node for the record's address, and the error worded for the record, its operation's deployment, the coin's name, the funds and the last quote only when it was made for the same record and the same request; without a node no funds are read",
  submit: "the submission: the gated step handed the record, the operation, the bundle and the quote of the submission, and the device prompt and signWith exactly as received (the step calls neither); then reported as sent with the operation's hash, then the lists read again, then the receipt awaited through the bundle for that hash, two minutes, every three seconds",
  submitFails: 'the submission: a gated step that fails reports nothing, reads nothing and awaits no receipt; a read of the lists that fails after the send is a failure of the step, after it is reported as sent',
  followReceipt: "the receipt: the outcome stored for the record's id and the request (best effort), the lists read again, the record found again by its id (else the one held) handed to the chain note, then the progress done; the end of the wait a time-out",
  cosign: "the co-signer's approval: the gated step handed the review, the device prompt and signWith exactly as received (the step calls neither); its payload returned; a failure returned",
  file: "a file: picked, its text read with the file's facts, then handed to the reader; a pick that fails, or a reader that refuses, is refused with the plain sentence of that error; a pick cancelled hands nothing",
  remove: "the removal: the record removed by its id, then the pending list's failure named from what the removal returned; a removal that fails names nothing",
  noSigner: 'no step calls the device prompt or signWith: the two that sign hand them to the gated steps of wallet/multisig.ts',
};

/** The rows of section 3 for a module with multisig-flow.ts's exports, as [name, ok, detail]. */
async function stepRows(flow) {
  const rows = [];
  const row = (name, ok, detail = '') => rows.push([name, Boolean(ok), detail]);
  const run = async (name, fn) => {
    const before = UNHANDLED.length;
    try {
      await fn();
      await settled();
    } catch (e) {
      row(name, false, `threw: ${e && e.message}`);
    }
    if (UNHANDLED.length > before) row(name, false, `a rejection nothing handled: ${UNHANDLED[before]?.message ?? UNHANDLED[before]}`);
  };
  const allLogs = [];
  const track = (f) => {
    allLogs.push(f);
    return f;
  };

  await run(R.table, async () => {
    const want = {
      menu: { create: 'create', import: 'import', cosign: 'cosign-input' },
      back: { create: 'list', 'create-review': 'create', detail: 'list', 'send-form': 'detail', collect: 'detail', import: 'list', 'import-review': 'import', 'cosign-input': 'list', 'cosign-review': 'cosign-input' },
      open: 'detail',
      reviewCreate: { reviewed: 'create-review' },
      start: 'send-form',
      continue: 'collect',
      buildRequest: { built: 'collect' },
      quote: { quoted: 'confirm' },
      confirmBack: 'collect',
      submit: { approved: 'sending', submitted: 'progress', cancelled: 'collect', failed: 'collect' },
      reviewImport: 'import-review',
      reviewCosign: 'cosign-review',
      cosign: { approved: 'cosign-done' },
      done: 'list',
      remove: { removed: 'list' },
    };
    const reached = new Set(JSON.stringify(flow.MULTISIG_PHASE_AFTER).match(/"[a-z-]+"/g).map((s) => s.slice(1, -1)));
    row(R.table, json(flow.MULTISIG_PHASE_AFTER) === json(want) && PHASES.every((p) => reached.has(p)), json(flow.MULTISIG_PHASE_AFTER));
  });

  await run(R.pure, async () => {
    const none = { ...FAKE_RECORD, operations: [DONE_OP] };
    row(R.pure, flow.collectingOperation(FAKE_RECORD) === OP && flow.collectingOperation(none) === null &&
      flow.startDiscardsAnOperation(FAKE_RECORD) === true && flow.startDiscardsAnOperation(none) === false &&
      flow.recordAgain([OTHER_RECORD, RECORD_AGAIN], 7, FAKE_RECORD) === RECORD_AGAIN && flow.recordAgain([OTHER_RECORD], 7, FAKE_RECORD) === FAKE_RECORD);
  });

  await run(R.receipt, async () => {
    const pending = { userOpHash: OP_HASH, state: 'pending', success: null, txHash: null };
    const done = flow.receiptApplied(pending, OP_HASH, SUMMARY);
    const timeout = flow.receiptApplied(pending, OP_HASH, null);
    const other = flow.receiptApplied(pending, `0x${'11'.repeat(32)}`, SUMMARY);
    row(R.receipt, same(done, { ...pending, state: 'done', success: false, txHash: TX_HASH }) && same(timeout, { ...pending, state: 'timeout' }) &&
      other === pending && flow.receiptApplied(null, OP_HASH, SUMMARY) === null, jsonBig([done, timeout, other]));
  });

  await run(R.lists, async () => {
    const f = track(fakes());
    const show = { records: f.cb('show records'), cosigned: f.cb('show cosigned'), funds: f.cb('show funds') };
    const out = await flow.loadLists(CHAIN, NODE, f.effects, show);
    const g = track(fakes());
    await flow.loadLists(CHAIN, null, g.effects, { records: g.cb('show records'), cosigned: g.cb('show cosigned'), funds: g.cb('show funds') });
    row(R.lists, out === LIST &&
      flowsTo(f, ['listMultisigRecords', 'show records', 'listMultisigCosignerApprovals', 'show cosigned', 'readMultisigFunds', 'readMultisigFunds', 'show funds']) &&
      same(f.call('listMultisigRecords').slice(1), [CHAIN]) && f.call('show records')[1] === LIST &&
      same(f.call('listMultisigCosignerApprovals').slice(1), [{ chain: CHAIN }]) && f.call('show cosigned')[1] === COSIGNED &&
      f.calls('readMultisigFunds').every((e) => e[1] === NODE) && same(f.calls('readMultisigFunds').map((e) => e[2]), [MULTISIG, OTHER_MULTISIG]) &&
      same(f.call('show funds')[1], FUNDS) &&
      flowsTo(g, ['listMultisigRecords', 'show records', 'listMultisigCosignerApprovals', 'show cosigned']), jsonBig([f.log, g.log]));
  });

  await run(R.focus, async () => {
    const noNode = track(fakes());
    await flow.followListDeployments(LIST, null, () => true, noNode.effects, noNode.reload);
    const left = track(fakes());
    await flow.followListDeployments(LIST, NODE, () => false, left.effects, left.reload);
    const changed = track(fakes());
    await flow.followListDeployments(LIST, NODE, () => true, changed.effects, changed.reload);
    const leftAfter = track(fakes());
    let active = true;
    await flow.followListDeployments(LIST, NODE, () => active, { refreshMultisigListDeployments: async (...a) => { leftAfter.log.push(['refreshMultisigListDeployments', ...a]); active = false; return [MULTISIG]; } }, leftAfter.reload);
    const nothing = track(fakes({ refreshMultisigListDeployments: [] }));
    await flow.followListDeployments(LIST, NODE, () => true, nothing.effects, nothing.reload);
    row(R.focus, noNode.log.length === 0 && left.log.length === 0 &&
      flowsTo(changed, ['refreshMultisigListDeployments', 'reload']) && changed.call('refreshMultisigListDeployments')[1] === NODE && changed.call('refreshMultisigListDeployments')[2] === LIST &&
      flowsTo(leftAfter, ['refreshMultisigListDeployments']) && flowsTo(nothing, ['refreshMultisigListDeployments']),
      jsonBig([noNode.log, left.log, changed.log, leftAfter.log, nothing.log]));
  });

  await run(R.chainNote, async () => {
    const f = track(fakes());
    flow.readChainNote(FAKE_RECORD, NODE, f.effects, { note: f.cb('note'), failed: f.cb('failed'), reloaded: f.cb('reloaded') });
    await settled();
    const g = track(fakes({ refreshMultisigDeployment: new Error('the node is down') }));
    flow.readChainNote(FAKE_RECORD, NODE, g.effects, { note: g.cb('note'), failed: g.cb('failed'), reloaded: g.cb('reloaded') });
    await settled();
    const h = track(fakes());
    flow.readChainNote(FAKE_RECORD, null, h.effects, { note: h.cb('note'), failed: h.cb('failed'), reloaded: h.cb('reloaded') });
    await settled();
    row(R.chainNote, flowsTo(f, ['refreshMultisigDeployment', 'note', 'reloaded']) && f.call('refreshMultisigDeployment')[1] === NODE && f.call('refreshMultisigDeployment')[2] === FAKE_RECORD &&
      f.call('note')[1] === 'the chain note' && flowsTo(g, ['refreshMultisigDeployment', 'failed']) && g.call('failed')[1]?.message === 'the node is down' && h.log.length === 0,
      jsonBig([f.log, g.log, h.log]));
  });

  await run(R.reviewCreate, async () => {
    const f = track(fakes());
    const out = flow.reviewCreate(SIGNER, FORM, OWN, f.effects);
    const g = track(fakes());
    const none = flow.reviewCreate(null, FORM, OWN, g.effects);
    const h = track(fakes({ buildMultisigConfig: { ok: false, error: 'the threshold is too low' } }));
    const refused = flow.reviewCreate(SIGNER, FORM, OWN, h.effects);
    row(R.reviewCreate, out.kind === 'reviewed' && out.check === CHECKED &&
      same(f.call('buildMultisigConfig').slice(1), [{ localSigner: SIGNER, localWeight: '4', cosigners: COSIGNERS, threshold: '5' }, OWN]) && f.call('buildMultisigConfig')[2] === OWN &&
      none.kind === 'no-phrase-signer' && g.log.length === 0 && refused.kind === 'refused' && refused.error === 'the threshold is too low',
      jsonBig([out, f.log, none, refused]));
  });

  await run(R.network, async () => {
    const f = track(fakes());
    await flow.checkNetwork(NODE, CHAIN, f.effects, f.cb('checked'));
    const g = track(fakes({ checkMultisigNetwork: ['No factory.', 'No module.'] }));
    const thrown = await flow.checkNetwork(NODE, CHAIN, g.effects, g.cb('checked')).then(() => null, (e) => e);
    row(R.network, flowsTo(f, ['checkMultisigNetwork', 'recordMultisigNetworkCheck', 'checked']) && f.call('checkMultisigNetwork')[1] === NODE && f.call('checkMultisigNetwork')[2] === CHAIN &&
      same(f.call('recordMultisigNetworkCheck').slice(1), [CHAIN, []]) &&
      flowsTo(g, ['checkMultisigNetwork', 'recordMultisigNetworkCheck', 'checked']) && same(g.call('recordMultisigNetworkCheck').slice(1), [CHAIN, ['No factory.', 'No module.']]) &&
      thrown?.message === 'No factory. No module.', jsonBig([f.log, g.log, thrown?.message]));
  });

  await run(R.create, async () => {
    const input = { reviewed: CHECKED, phraseSigner: SIGNER, node: NODE, chain: CHAIN, name: 'Family vault' };
    const f = track(fakes());
    const out = await flow.create(input, f.effects, f.cb('checked'), f.reload);
    const g = track(fakes({ checkMultisigNetwork: ['No factory.'] }));
    const problems = await flow.create(input, g.effects, g.cb('checked'), g.reload);
    const h = track(fakes({ createMultisigRecord: new Error('the store is full') }));
    const storeFails = await flow.create(input, h.effects, h.cb('checked'), h.reload);
    const k = track(fakes({ reload: new Error('the store cannot be read') }));
    const readFails = await flow.create(input, k.effects, k.cb('checked'), k.reload);
    row(R.create, out.kind === 'created' && out.record === FAKE_RECORD &&
      flowsTo(f, ['checkMultisigNetwork', 'recordMultisigNetworkCheck', 'checked', 'createMultisigRecord', 'reload']) &&
      f.call('checkMultisigNetwork')[2] === CHAIN && same(f.call('createMultisigRecord').slice(1), [{ chain: CHAIN, config: CONFIG, localSigner: SIGNER, name: 'Family vault' }]) && f.call('createMultisigRecord')[1].config === CONFIG &&
      problems.kind === 'failed' && problems.error.message === 'No factory.' && flowsTo(g, ['checkMultisigNetwork', 'recordMultisigNetworkCheck', 'checked']) &&
      storeFails.kind === 'failed' && storeFails.error.message === 'the store is full' && !h.names().includes('reload') &&
      readFails.kind === 'failed' && readFails.error.message === 'the store cannot be read' && k.names().includes('createMultisigRecord'),
      jsonBig([out, f.log, problems, g.log, storeFails, h.log, readFails]));
  });

  await run(R.importRecord, async () => {
    const input = { parsed: PARSED, chain: CHAIN, node: NODE, ownAccounts: OWN };
    const f = track(fakes());
    const out = await flow.importRecord(input, f.effects, f.cb('checked'), f.reload);
    const g = track(fakes());
    const elsewhere = await flow.importRecord({ ...input, parsed: PARSED_ELSEWHERE }, g.effects, g.cb('checked'), g.reload);
    const h = track(fakes({ checkMultisigNetwork: ['No module.'] }));
    const problems = await flow.importRecord(input, h.effects, h.cb('checked'), h.reload);
    row(R.importRecord, out.kind === 'imported' && out.record === FAKE_RECORD &&
      flowsTo(f, ['checkMultisigNetwork', 'recordMultisigNetworkCheck', 'checked', 'importMultisigRecord', 'reload']) && f.call('checkMultisigNetwork')[2] === CHAIN &&
      f.call('importMultisigRecord')[1] === PARSED && f.call('importMultisigRecord')[2] === OWN &&
      elsewhere.kind === 'other-chain' && elsewhere.chainId === '84532' && g.log.length === 0 &&
      problems.kind === 'failed' && problems.error.message === 'No module.' && !h.names().includes('importMultisigRecord'),
      jsonBig([out, f.log, elsewhere, g.log, problems, h.log]));
  });

  await run(R.calls, async () => {
    const f = track(fakes());
    const coin = flow.requestCalls({ recipient: TYPED, amount: '0.5', asset: flow.MULTISIG_NATIVE, tokens: TOKENS }, f.effects);
    const g = track(fakes());
    const token = flow.requestCalls({ recipient: TYPED, amount: '12', asset: TOKEN.assetId, tokens: TOKENS }, g.effects);
    const h = track(fakes({ validateRecipient: { ok: false, error: 'Not an address.' } }));
    const bad = flow.requestCalls({ recipient: TYPED, amount: '0.5', asset: flow.MULTISIG_NATIVE, tokens: TOKENS }, h.effects);
    const k = track(fakes());
    const untracked = flow.requestCalls({ recipient: TYPED, amount: '1', asset: 'erc20:0xnot', tokens: TOKENS }, k.effects);
    const m = track(fakes({ parseUnits: new Error('Invalid amount.') }));
    const unparsed = flow.requestCalls({ recipient: TYPED, amount: 'x', asset: flow.MULTISIG_NATIVE, tokens: TOKENS }, m.effects);
    row(R.calls, coin.kind === 'calls' && same(coin.calls, [{ to: NORMALIZED, value: 318n, data: new Uint8Array(0) }]) &&
      same(f.call('validateRecipient').slice(1), [KEY_CHAIN, TYPED]) && same(f.call('parseUnits').slice(1), ['0.5', 18]) &&
      token.kind === 'calls' && token.calls === CALLS && same(g.call('parseUnits').slice(1), ['12', 6]) && same(g.call('aaErc20TransferCalls').slice(1), [USDC, NORMALIZED, 206n]) &&
      bad.kind === 'invalid-recipient' && bad.error === 'Not an address.' && flowsTo(h, ['validateRecipient']) &&
      untracked.kind === 'refused' && untracked.error.message === 'Choose a token tracked on this network.' &&
      unparsed.kind === 'refused' && unparsed.error.message === 'Invalid amount.',
      jsonBig([coin, f.log, token, g.log, bad, untracked, unparsed]));
  });

  await run(R.build, async () => {
    const f = track(fakes());
    const out = await flow.buildRequest({ record: FAKE_RECORD, calls: CALLS, node: NODE, nativeSymbol: 'test ETH', tokens: TOKENS }, f.effects, f.reload);
    const g = track(fakes({ prepareMultisigRequest: new Error('the node answers for another network') }));
    const failedOut = await flow.buildRequest({ record: FAKE_RECORD, calls: CALLS, node: NODE, nativeSymbol: 'test ETH', tokens: TOKENS }, g.effects, g.reload);
    const args = f.call('prepareMultisigRequest')?.[1];
    row(R.build, out.kind === 'built' && out.op === NEXT_OP && flowsTo(f, ['prepareMultisigRequest', 'reload']) &&
      args.record === FAKE_RECORD && args.calls === CALLS && args.node === NODE && args.nativeSymbol === 'test ETH' && args.tokens === TOKENS &&
      failedOut.kind === 'failed' && flowsTo(g, ['prepareMultisigRequest']), jsonBig([out, f.log, failedOut, g.log]));
  });

  await run(R.approval, async () => {
    const f = track(fakes());
    const out = await flow.addApproval(FAKE_RECORD, OP, 'the approval text', f.effects);
    const g = track(fakes({ addMultisigApproval: new Error('Not a signer.') }));
    const thrown = await flow.addApproval(FAKE_RECORD, OP, 'the approval text', g.effects).then(() => null, (e) => e);
    row(R.approval, out === NEXT_OP && flowsTo(f, ['addMultisigApproval', 'saveMultisigOperation']) &&
      f.call('addMultisigApproval')[1] === FAKE_RECORD && f.call('addMultisigApproval')[2] === OP && f.call('addMultisigApproval')[3] === 'the approval text' &&
      f.call('saveMultisigOperation')[1] === 7 && f.call('saveMultisigOperation')[2] === NEXT_OP &&
      thrown?.message === 'Not a signer.' && flowsTo(g, ['addMultisigApproval']), jsonBig([f.log, g.log]));
  });

  await run(R.quote, async () => {
    const f = track(fakes());
    const out = await flow.quoteSubmission({ record: FAKE_RECORD, op: OP, nodeUrl: NODE_URL, chain: CHAIN }, f.effects);
    const g = track(fakes({ getAaConfig: { tag: 'no bundler', bundlerUrl: null } }));
    const none = await flow.quoteSubmission({ record: FAKE_RECORD, op: OP, nodeUrl: NODE_URL, chain: CHAIN }, g.effects);
    const args = f.call('prepareMultisigSubmission')?.[1];
    row(R.quote, out.kind === 'quoted' && out.submission === SUBMISSION && same(out.seen, { recordId: 7, requestId: REQUEST_ID, fee: 900n, amount: 1_000n }) &&
      flowsTo(f, ['getAaConfig', 'prepareMultisigSubmission']) && same(f.call('getAaConfig').slice(1), [CHAIN]) &&
      args.record === FAKE_RECORD && args.op === OP && args.nodeUrl === NODE_URL && args.bundlerUrl === BUNDLER_URL &&
      none.kind === 'failed' && none.error.message === 'No bundler is configured for this network (Settings → Account Abstraction).' && flowsTo(g, ['getAaConfig']),
      jsonBig([out, f.log, none, g.log]));
  });

  await run(R.errorText, async () => {
    const e = new Error('AA21 did not pay prefund');
    const input = { record: FAKE_RECORD, op: OP, lastQuote: SEEN, node: NODE, nativeSymbol: 'test ETH' };
    const f = track(fakes());
    const out = await flow.submitErrorText(e, input, f.effects);
    const g = track(fakes());
    await flow.submitErrorText(e, { ...input, lastQuote: { ...SEEN, requestId: OTHER_REQUEST } }, g.effects);
    const h = track(fakes());
    await flow.submitErrorText(e, { ...input, lastQuote: { ...SEEN, recordId: 9 } }, h.effects);
    const k = track(fakes());
    await flow.submitErrorText(e, { ...input, node: null }, k.effects);
    const m = track(fakes());
    const bare = await flow.submitErrorText(e, { ...input, record: null }, m.effects);
    const n = track(fakes());
    const bareOp = await flow.submitErrorText('a plain string', { ...input, op: null }, n.effects);
    const words = f.call('multisigSubmitErrorText');
    row(R.errorText, out === 'the worded error' && flowsTo(f, ['readMultisigFunds', 'multisigSubmitErrorText']) &&
      f.call('readMultisigFunds')[1] === NODE && f.call('readMultisigFunds')[2] === MULTISIG &&
      words[1] === e && words[2].record === FAKE_RECORD && words[2].deploys === true && words[2].symbol === 'test ETH' && words[2].lastQuote === SEEN && words[2].funds === FUNDS[MULTISIG] &&
      g.call('multisigSubmitErrorText')[2].lastQuote === null && h.call('multisigSubmitErrorText')[2].lastQuote === null &&
      flowsTo(k, ['multisigSubmitErrorText']) && k.call('multisigSubmitErrorText')[2].funds === null &&
      bare === 'AA21 did not pay prefund' && m.log.length === 0 && bareOp === 'a plain string' && n.log.length === 0,
      jsonBig([f.log, g.log, h.log, k.log, bare, bareOp]));
  });

  const RECEIPT_SHOW = (f) => ({ reload: f.reload, chainNote: f.cb('chainNote'), progress: (update) => f.log.push(['progress', update({ userOpHash: OP_HASH, state: 'pending', success: null, txHash: null })]) });
  await run(R.submit, async () => {
    const f = track(fakes());
    const input = { record: FAKE_RECORD, op: OP, submission: SUBMISSION, requireAuth: f.requireAuth, signWith: f.signWith };
    const out = await flow.submit(input, f.effects, f.cb('sent'), RECEIPT_SHOW(f));
    await settled();
    const args = f.call('submitMultisigWithGate')?.[1];
    row(R.submit, out.kind === 'submitted' && out.userOpHash === OP_HASH &&
      json(f.names().slice(0, 4)) === json(['submitMultisigWithGate', 'sent', 'reload', 'waitForAaReceipt']) &&
      json(Object.keys(args)) === json(['record', 'op', 'bundle', 'quote', 'requireAuth', 'signWith']) &&
      args.record === FAKE_RECORD && args.op === OP && args.bundle === BUNDLE && args.quote === QUOTE && args.requireAuth === f.requireAuth && args.signWith === f.signWith &&
      f.call('sent')[1] === OP_HASH && f.call('waitForAaReceipt')[1] === BUNDLE && f.call('waitForAaReceipt')[2] === OP_HASH &&
      same(f.call('waitForAaReceipt')[3], { timeoutMs: 120_000, pollMs: 3_000 }), jsonBig(f.log));
  });
  await run(R.submitFails, async () => {
    const f = track(fakes({ submitMultisigWithGate: new Error('the bundler refused') }));
    const out = await flow.submit({ record: FAKE_RECORD, op: OP, submission: SUBMISSION, requireAuth: f.requireAuth, signWith: f.signWith }, f.effects, f.cb('sent'), RECEIPT_SHOW(f));
    const g = track(fakes({ reload: new Error('the store cannot be read') }));
    const after = await flow.submit({ record: FAKE_RECORD, op: OP, submission: SUBMISSION, requireAuth: g.requireAuth, signWith: g.signWith }, g.effects, g.cb('sent'), RECEIPT_SHOW(g));
    await settled();
    row(R.submitFails, out.kind === 'failed' && out.error.message === 'the bundler refused' && flowsTo(f, ['submitMultisigWithGate']) &&
      after.kind === 'failed' && after.error.message === 'the store cannot be read' && flowsTo(g, ['submitMultisigWithGate', 'sent', 'reload']), jsonBig([f.log, g.log]));
  });

  await run(R.followReceipt, async () => {
    const f = track(fakes({ reload: [OTHER_RECORD, RECORD_AGAIN] }));
    flow.followReceipt({ bundle: BUNDLE, userOpHash: OP_HASH, record: FAKE_RECORD, requestId: REQUEST_ID }, f.effects, RECEIPT_SHOW(f));
    await settled();
    const g = track(fakes({ recordMultisigOutcome: new Error('the store is full'), reload: new Error('the store cannot be read') }));
    flow.followReceipt({ bundle: BUNDLE, userOpHash: OP_HASH, record: FAKE_RECORD, requestId: REQUEST_ID }, g.effects, RECEIPT_SHOW(g));
    await settled();
    const h = track(fakes({ waitForAaReceipt: new Error('timed out') }));
    flow.followReceipt({ bundle: BUNDLE, userOpHash: OP_HASH, record: FAKE_RECORD, requestId: REQUEST_ID }, h.effects, RECEIPT_SHOW(h));
    await settled();
    row(R.followReceipt, flowsTo(f, ['waitForAaReceipt', 'recordMultisigOutcome', 'reload', 'chainNote', 'progress']) &&
      f.call('recordMultisigOutcome')[1] === 7 && f.call('recordMultisigOutcome')[2] === REQUEST_ID && f.call('recordMultisigOutcome')[3] === SUMMARY &&
      f.call('chainNote')[1] === RECORD_AGAIN && same(f.call('progress')[1], { userOpHash: OP_HASH, state: 'done', success: false, txHash: TX_HASH }) &&
      flowsTo(g, ['waitForAaReceipt', 'recordMultisigOutcome', 'reload', 'chainNote', 'progress']) && g.call('chainNote')[1] === FAKE_RECORD &&
      flowsTo(h, ['waitForAaReceipt', 'progress']) && h.call('progress')[1].state === 'timeout', jsonBig([f.log, g.log, h.log]));
  });

  await run(R.cosign, async () => {
    const f = track(fakes());
    const out = await flow.cosign({ review: REVIEW, requireAuth: f.requireAuth, signWith: f.signWith }, f.effects);
    const g = track(fakes({ cosignWithGate: new Error('cancelled') }));
    const failedOut = await flow.cosign({ review: REVIEW, requireAuth: g.requireAuth, signWith: g.signWith }, g.effects);
    const args = f.call('cosignWithGate')?.[1];
    row(R.cosign, out.kind === 'approved' && out.payload === PAYLOAD && flowsTo(f, ['cosignWithGate']) &&
      json(Object.keys(args)) === json(['review', 'requireAuth', 'signWith']) && args.review === REVIEW && args.requireAuth === f.requireAuth && args.signWith === f.signWith &&
      failedOut.kind === 'failed' && failedOut.error.message === 'cancelled', jsonBig([out, f.log, failedOut]));
  });

  await run(R.file, async () => {
    const f = track(fakes());
    const out = await flow.readFileInto(f.cb('accept'), f.effects);
    const g = track(fakes({ pickRecordFile: new Error('the cache copy was denied') }));
    const pickFails = await flow.readFileInto(g.cb('accept'), g.effects);
    const h = track(fakes({ pickRecordFile: null }));
    const cancelled = await flow.readFileInto(h.cb('accept'), h.effects);
    const k = track(fakes());
    const refused = await flow.readFileInto(() => {
      throw new Error('not a request');
    }, k.effects);
    row(R.file, out.kind === 'accepted' && flowsTo(f, ['pickRecordFile', 'multisigFileText', 'accept']) &&
      f.call('multisigFileText')[1] === 'the file text' && f.call('multisigFileText')[2] === PICKED && f.call('accept')[1] === 'the text of the file' &&
      pickFails.kind === 'refused' && pickFails.message === 'refused: the cache copy was denied' && !g.names().includes('accept') &&
      cancelled.kind === 'none' && flowsTo(h, ['pickRecordFile']) &&
      refused.kind === 'refused' && refused.message === 'refused: not a request', jsonBig([f.log, pickFails, cancelled, refused]));
  });

  await run(R.remove, async () => {
    const f = track(fakes());
    const out = await flow.removeRecord(7, f.effects);
    const g = track(fakes({ removeMultisigRecord: new Error('the store is full') }));
    const failedOut = await flow.removeRecord(7, g.effects);
    row(R.remove, out.kind === 'removed' && out.failure === FAILURE && flowsTo(f, ['removeMultisigRecord', 'removalPendingFailure']) &&
      f.call('removeMultisigRecord')[1] === 7 && f.call('removalPendingFailure')[1] === PENDING &&
      failedOut.kind === 'failed' && failedOut.error.message === 'the store is full' && flowsTo(g, ['removeMultisigRecord']), jsonBig([out, f.log, failedOut, g.log]));
  });

  row(R.noSigner, allLogs.length >= 20 && allLogs.every((f) => !f.names().includes('requireAuth') && !f.names().includes('signWith')),
    `${allLogs.length} runs`);
  return rows;
}

const FLOW = await import(pathToFileURL(join(APP_ROOT, FLOW_FILE)).href);
const REAL_ROWS = await stepRows(FLOW);
for (const [name, ok, detail] of REAL_ROWS) check(name, ok, detail);

const flowMutants = mutantLoader({ root: APP_ROOT, tag: 'multisig-flow' });
/** A mutant of multisig-flow.ts, caught when the row named `rowName` fails on it. */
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
  const hits = (await stepRows(mod)).filter(([n]) => n === rowName);
  check(name, hits.some(([, ok]) => !ok), hits.length > 0 ? 'the row passed on the mutant' : 'the row did not run on the mutant');
}

for (const [what, pairs, rowName] of [
  // The table and the pure functions.
  ["a phase of the flow's table changed: a cancelled submission goes to the confirm", [["  submit: { approved: 'sending', submitted: 'progress', cancelled: 'collect', failed: 'collect' },", "  submit: { approved: 'sending', submitted: 'progress', cancelled: 'confirm', failed: 'collect' },"]], R.table],
  ["a phase of the flow's table changed: Back from the co-signer's review goes to the list", [["    'cosign-review': 'cosign-input',", "    'cosign-review': 'list',"]], R.table],
  ['the collecting operation taken as the first operation', [["  return record.operations.find((o) => o.status === 'collecting') ?? null;", '  return record.operations[0] ?? null;']], R.pure],
  ['a new operation said to discard one whatever the statuses', [["  return record.operations.some((o) => o.status === 'collecting');", '  return record.operations.length > 0;']], R.pure],
  ['a record read again taken as the one held', [['  return list.find((r) => r.id === id) ?? held;', '  return held;']], R.pure],
  ["a receipt applied to another operation's progress", [['  if (!(prev && prev.userOpHash === userOpHash)) return prev;', '  if (!prev) return prev;']], R.receipt],
  ['the end of the wait shown as done', [["{ ...prev, state: 'done', success: summary.success, txHash: summary.txHash } : { ...prev, state: 'timeout' }", "{ ...prev, state: 'done', success: summary.success, txHash: summary.txHash } : { ...prev, state: 'done' }"]], R.receipt],
  // The lists.
  ['the records shown after the co-signer\'s approvals are read', [['  show.records(list);\n  show.cosigned(await effects.listMultisigCosignerApprovals({ chain }));', '  const entries0 = await effects.listMultisigCosignerApprovals({ chain });\n  show.records(list);\n  show.cosigned(entries0);']], R.lists],
  ["the co-signer's approvals read for every network", [['  show.cosigned(await effects.listMultisigCosignerApprovals({ chain }));', '  show.cosigned(await effects.listMultisigCosignerApprovals({}));']], R.lists],
  ["the funds read by the record's id instead of its address", [['await effects.readMultisigFunds(node, r.address)] as const', 'await effects.readMultisigFunds(node, String(r.id))] as const']], R.lists],
  ['the deployments read after the screen was left', [['  if (!node || !isActive()) return;', '  if (!node) return;']], R.focus],
  ['the lists read again after the screen was left', [['  if (changed.length > 0 && isActive()) await reload();', '  if (changed.length > 0) await reload();']], R.focus],
  ['the lists read again when nothing changed', [['  if (changed.length > 0 && isActive()) await reload();', '  if (isActive()) await reload();']], R.focus],
  ['the chain note shown without the lists read again', [['      show.note(note);\n      show.reloaded();', '      show.note(note);']], R.chainNote],
  ['a failed chain read shown as a note', [['    (e: unknown) => show.failed(e),', "    () => show.note('Not deployed yet.'),"]], R.chainNote],
  // Create and import.
  ['the config built without a recovery-phrase signer', [["  if (!phraseSigner) return { kind: 'no-phrase-signer' };\n", '']], R.reviewCreate],
  ["the config built with the threshold as this wallet's weight", [['{ localSigner: phraseSigner, localWeight: form.localWeight, cosigners: form.cosigners, threshold: form.threshold }', '{ localSigner: phraseSigner, localWeight: form.threshold, cosigners: form.cosigners, threshold: form.threshold }']], R.reviewCreate],
  ["the network's check recorded for the key's id", [['  effects.recordMultisigNetworkCheck(chain, problems);', "  effects.recordMultisigNetworkCheck('eip155:1', problems);"]], R.network],
  ['the problems found not thrown', [["  if (problems.length > 0) throw new Error(problems.join(' '));", '  void problems;']], R.network],
  ['the network check skipped at Create', [['    await checkNetwork(node, chain, effects, checked);\n    const record = await effects.createMultisigRecord(', '    const record = await effects.createMultisigRecord(']], R.create],
  ['the record created without the lists read again', [["    const record = await effects.createMultisigRecord({ chain, config: reviewed.config, localSigner: phraseSigner, name });\n    await reload();", "    const record = await effects.createMultisigRecord({ chain, config: reviewed.config, localSigner: phraseSigner, name });"]], R.create],
  ['a record of another network imported', [["  if (parsed.chain !== chain) return { kind: 'other-chain', chainId: parsed.facts.chainId };\n", '']], R.importRecord],
  ['the record imported before the network check', [['    await checkNetwork(node, chain, effects, checked);\n    const record = await effects.importMultisigRecord(parsed, ownAccounts);', '    const record = await effects.importMultisigRecord(parsed, ownAccounts);\n    await checkNetwork(node, chain, effects, checked);']], R.importRecord],
  // The request.
  ["the recipient checked on the network's id instead of the key's", [['  const to = effects.validateRecipient(effects.keyChain, input.recipient);', "  const to = effects.validateRecipient('eip155:11155111', input.recipient);"]], R.calls],
  ['the recipient as typed sent instead of the checked one', [['      return { kind: \'calls\', calls: [{ to: to.normalized, value: effects.parseUnits(input.amount, 18), data: new Uint8Array(0) }] };', '      return { kind: \'calls\', calls: [{ to: input.recipient, value: effects.parseUnits(input.amount, 18), data: new Uint8Array(0) }] };']], R.calls],
  ["a token's amount read with the coin's decimals", [['effects.parseUnits(input.amount, token.decimals)', 'effects.parseUnits(input.amount, 18)']], R.calls],
  ['a token not tracked sent as the coin', [["    if (!token) throw new Error('Choose a token tracked on this network.');", '    if (!token) return { kind: \'calls\', calls: [] };']], R.calls],
  ['the request prepared without the tokens', [['nativeSymbol: input.nativeSymbol, tokens: input.tokens });', 'nativeSymbol: input.nativeSymbol, tokens: [] });']], R.build],
  ['an approval stored as the operation before it', [['  await effects.saveMultisigOperation(record.id, next);', '  await effects.saveMultisigOperation(record.id, op);']], R.approval],
  // The quote and the wording.
  ['the quote prepared through the node as the bundler', [['{ record, op, nodeUrl, bundlerUrl: config.bundlerUrl }', '{ record, op, nodeUrl, bundlerUrl: nodeUrl }']], R.quote],
  ['the quote prepared with no bundler configured', [["    if (!config.bundlerUrl) throw new Error('No bundler is configured for this network (Settings → Account Abstraction).');", '']], R.quote],
  ['the last quote seen recorded for the operation\'s nonce instead of its request', [['seen: { recordId: record.id, requestId: op.requestId,', 'seen: { recordId: record.id, requestId: String(op.nonce),']], R.quote],
  ["the last quote of another request used", [['lastQuote.recordId === record.id && lastQuote.requestId === op.requestId ? lastQuote : null;', 'lastQuote.recordId === record.id ? lastQuote : null;']], R.errorText],
  ["the last quote of another record used", [['lastQuote.recordId === record.id && lastQuote.requestId === op.requestId ? lastQuote : null;', 'lastQuote.requestId === op.requestId ? lastQuote : null;']], R.errorText],
  ['the error worded without the funds read now', [['  const current = node ? await effects.readMultisigFunds(node, record.address) : null;', '  const current = null;']], R.errorText],
  ["the error worded for an operation that never deploys", [['{ record, deploys: op.deploys, symbol: nativeSymbol, lastQuote: last, funds: current }', '{ record, deploys: false, symbol: nativeSymbol, lastQuote: last, funds: current }']], R.errorText],
  ['the error with no operation on view worded with its name', [['  if (!record || !op) return e instanceof Error ? e.message : String(e);', '  if (!record || !op) return String(e);']], R.errorText],
  // The submission and the co-signer's approval.
  ['the submission handed a device prompt that is not asked', [['      requireAuth,\n      signWith,\n    });', '      requireAuth: async () => ({ ok: true as const, gated: true }),\n      signWith,\n    });']], R.submit],
  ['the submission handed a signWith that the step asks itself first', [["  const { record, op, submission, requireAuth, signWith } = input;\n  try {", "  const { record, op, submission, requireAuth, signWith } = input;\n  await signWith('eip155:1', record.localSigner, async () => undefined as never);\n  try {"]], R.submit],
  ['the device prompt asked by the step before the gated step', [["  const { record, op, submission, requireAuth, signWith } = input;\n  try {", "  const { record, op, submission, requireAuth, signWith } = input;\n  await requireAuth('Approve');\n  try {"]], R.noSigner],
  ['the submission sent with the bundle of another quote', [['      bundle: submission.bundle,\n      quote: submission.quote,', '      bundle: submission.quote as unknown as AaClientBundle,\n      quote: submission.quote,']], R.submit],
  ['the lists read before the submission is reported as sent', [['    sent(userOpHash);\n    await show.reload();', '    await show.reload();\n    sent(userOpHash);']], R.submit],
  ['a failed read of the lists after the send not a failure', [['    await show.reload();\n    followReceipt(', '    await show.reload().catch(() => null);\n    followReceipt(']], R.submitFails],
  ['the receipt awaited for a shorter time', [['{ timeoutMs: 120_000, pollMs: 3_000 }', '{ timeoutMs: 60_000, pollMs: 3_000 }']], R.submit],
  ["the outcome stored for the request of another operation", [['      await effects.recordMultisigOutcome(record.id, requestId, summary).catch(() => undefined);', "      await effects.recordMultisigOutcome(record.id, userOpHash, summary).catch(() => undefined);"]], R.followReceipt],
  ['a failure to store the outcome stopping the rest', [['      await effects.recordMultisigOutcome(record.id, requestId, summary).catch(() => undefined);', '      await effects.recordMultisigOutcome(record.id, requestId, summary);']], R.followReceipt],
  ['the chain note made for the record held instead of the one read again', [['      show.chainNote(list?.find((r) => r.id === record.id) ?? record);', '      show.chainNote(record);']], R.followReceipt],
  ["the co-signer's approval handed a device prompt that is not asked", [['{ review: input.review, requireAuth: input.requireAuth, signWith: input.signWith }', '{ review: input.review, requireAuth: async () => ({ ok: true as const, gated: true }), signWith: input.signWith }']], R.cosign],
  // Files and removal.
  ["a file's text handed on without the file's facts", [['    await accept(effects.multisigFileText(picked.text, picked));', "    await accept(effects.multisigFileText(picked.text, { text: picked.text, name: '' } as never));"]], R.file],
  ['a pick that fails thrown instead of refused', [['    picked = await effects.pickRecordFile();\n  } catch (e) {\n    return { kind: \'refused\', message: effects.multisigFileRefusal(e) };', '    picked = await effects.pickRecordFile();\n  } catch (e) {\n    throw e;']], R.file],
  ["the pending list's failure named from the record's id", [["  return { kind: 'removed', failure: effects.removalPendingFailure(pending) };", "  return { kind: 'removed', failure: effects.removalPendingFailure(id as never) };"]], R.remove],
]) {
  await flowMutant(what, pairs, rowName);
}

// ---------------------------------------------------------------------------
// 4. The order of the gates, and what multisig-flow.ts loads and reaches
// ---------------------------------------------------------------------------

console.log("\ncheck-multisig-flow: 4. the gates' order in wallet/multisig.ts and in the stand-ins that take its place; multisig-flow.ts loads and reaches nothing of React Native, AsyncStorage, the key vault or the device prompt");

/** The text of a function `name` (from its declaration to the next top-level declaration) in `text`, or ''. */
function bodyOf(text, start, ends) {
  const i = text.indexOf(start);
  if (i < 0) return '';
  const j = text.indexOf(ends, i + start.length);
  return j < 0 ? '' : text.slice(i, j);
}
/** The first anchor of `anchors` not found in `text` after the one before it, or ''. */
function orderGap(text, anchors) {
  let at = 0;
  for (const a of anchors) {
    const i = text.indexOf(a, at);
    if (i < 0) return a;
    at = i + a.length;
  }
  return '';
}
const GATES = {
  submit: {
    module: ['export async function submitMultisigWithGate(params: {', '\n}\n'],
    moduleAnchors: ["assertFeatureAllowed('multisig', record.chain);", 'await checkAaQuoteBeforeApproval(bundle.bundler, quote);', 'await params.requireAuth(', 'if (!auth.ok) throw new MultisigAuthCancelledError(auth.message);', 'await params.signWith(EVM_CHAIN_ID, record.localSigner, (signer) => sendAa(bundle, signer, quote, { kind: \'multisig\' }));', 'await mutate(params.store ?? AsyncStorage,', "o.status = 'submitted';", 'return { userOpHash };'],
    tracer: ['    submitMultisigWithGate: async (params) => {', '\n    },\n'],
    tracerAnchors: ["feature('multisig', rec.chain);", 'await checkAaQuoteBeforeApproval(bundle.bundler, quote);', 'await params.requireAuth(', 'if (!auth.ok) throw new MS.MultisigAuthCancelledError(auth.message);', "await params.signWith(SEND.EVM_CHAIN_ID, rec.localSigner, (signer) => sendAa(bundle, signer.address, quote, { kind: 'multisig' }));", "await MS.saveMultisigOperation(rec.id, { ...op, status: 'submitted',", 'return { userOpHash };'],
  },
  cosign: {
    module: ['export async function cosignWithGate(params: {', '\n}\n'],
    moduleAnchors: ["assertFeatureAllowed('multisig', params.review.chain);", "await params.requireAuth(t('prompt.multisig.cosign'));", 'if (!auth.ok) throw new MultisigAuthCancelledError(auth.message);', 'await params.signWith(EVM_CHAIN_ID, params.review.signer.address, async (signer) =>', 'approveMultisigAsCosigner(params.review, signer),', 'await recordMultisigCosignerApproval(params.review,', 'return { ...out, recorded };'],
    tracer: ['    cosignWithGate: async (params) => {', '\n    },\n'],
    tracerAnchors: ["feature('multisig', params.review.chain);", "await params.requireAuth(I18N.t('prompt.multisig.cosign'));", 'if (!auth.ok) throw new MS.MultisigAuthCancelledError(auth.message);', 'await params.signWith(SEND.EVM_CHAIN_ID, params.review.signer.address, async (signer) => {', 'return MS.approveMultisigAsCosigner(params.review, signer);', 'await MS.recordMultisigCosignerApproval(params.review, Date.now(), store);', 'return { ...out, recorded };'],
  },
};
const MODULE_TEXT = readApp(MODULE_FILE);
const TRACER_TEXT = readFileSync(TRACER_FILE, 'utf8');
/** The gaps of both texts for one gated step: [module gap, stand-in gap]. */
const gateGaps = (g, moduleText, tracerText) => [orderGap(bodyOf(moduleText, ...g.module), g.moduleAnchors), orderGap(bodyOf(tracerText, ...g.tracer), g.tracerAnchors)];
{
  const [m, s] = gateGaps(GATES.submit, MODULE_TEXT, TRACER_TEXT);
  check("the submission's gates, in wallet/multisig.ts (submitMultisigWithGate) and in its stand-in alike: the feature on the record's network, the bundler's check of the quote, the device prompt, a cancel refused, then signWith for the record's signer with the send inside it, then the store", m === '' && s === '', `module: ${m || 'in order'}; stand-in: ${s || 'in order'}`);
  const [cm, cs] = gateGaps(GATES.cosign, MODULE_TEXT, TRACER_TEXT);
  check("the co-signer's gates, in wallet/multisig.ts (cosignWithGate) and in its stand-in alike: the feature on the review's network, the device prompt, a cancel refused, then signWith for the review's signer with the approval made inside it, then the history (best effort)", cm === '' && cs === '', `module: ${cm || 'in order'}; stand-in: ${cs || 'in order'}`);
}
for (const [what, gate, side, from, to, alsoFrom = null, alsoTo = null] of [
  ["the module's device prompt after signWith", 'submit', 'module', "  const auth = await params.requireAuth(\n    t('prompt.multisig.submit', { weight: multisigWeightProgress(record, op).weight, threshold: record.threshold }),\n  );\n  if (!auth.ok) throw new MultisigAuthCancelledError(auth.message);\n  const { userOpHash } = await params.signWith(EVM_CHAIN_ID, record.localSigner, (signer) => sendAa(bundle, signer, quote, { kind: 'multisig' }));",
    "  const { userOpHash } = await params.signWith(EVM_CHAIN_ID, record.localSigner, (signer) => sendAa(bundle, signer, quote, { kind: 'multisig' }));\n  const auth = await params.requireAuth(\n    t('prompt.multisig.submit', { weight: multisigWeightProgress(record, op).weight, threshold: record.threshold }),\n  );\n  if (!auth.ok) throw new MultisigAuthCancelledError(auth.message);"],
  ["the module's bundler check after the device prompt", 'submit', 'module', "  await checkAaQuoteBeforeApproval(bundle.bundler, quote);\n  const auth = await params.requireAuth(\n    t('prompt.multisig.submit', { weight: multisigWeightProgress(record, op).weight, threshold: record.threshold }),\n  );\n",
    "  const auth = await params.requireAuth(\n    t('prompt.multisig.submit', { weight: multisigWeightProgress(record, op).weight, threshold: record.threshold }),\n  );\n  await checkAaQuoteBeforeApproval(bundle.bundler, quote);\n"],
  ["the module's co-signer prompt after signWith", 'cosign', 'module', "  const auth = await params.requireAuth(t('prompt.multisig.cosign'));\n  if (!auth.ok) throw new MultisigAuthCancelledError(auth.message);\n",
    ''],
  ["the stand-in's device prompt after signWith", 'submit', 'tracer', "      const auth = await params.requireAuth(I18N.t('prompt.multisig.submit', { weight: MS.multisigWeightProgress(rec, op).weight, threshold: rec.threshold }));\n      if (!auth.ok) throw new MS.MultisigAuthCancelledError(auth.message);\n",
    ''],
  ["the stand-in's co-signer history written before the device prompt", 'cosign', 'tracer', "      const auth = await params.requireAuth(I18N.t('prompt.multisig.cosign'));",
    "      await MS.recordMultisigCosignerApproval(params.review, Date.now(), store);\n      const auth = await params.requireAuth(I18N.t('prompt.multisig.cosign'));", "        await MS.recordMultisigCosignerApproval(params.review, Date.now(), store);\n        recorded = true;", '        recorded = true;'],
]) {
  const name = `MUTANT (${what}) is caught by the gates' order`;
  const base = side === 'module' ? MODULE_TEXT : TRACER_TEXT;
  const n = base.split(from).length - 1;
  if (n !== 1) {
    check(name, false, `mutant not built: anchor found ${n} times`);
    continue;
  }
  let moved = base.replace(from, () => to);
  if (alsoFrom !== null) {
    const m2 = moved.split(alsoFrom).length - 1;
    if (m2 !== 1) {
      check(name, false, `mutant not built: second anchor found ${m2} times`);
      continue;
    }
    moved = moved.replace(alsoFrom, () => alsoTo);
  }
  const [m, s] = gateGaps(GATES[gate], side === 'module' ? moved : MODULE_TEXT, side === 'tracer' ? moved : TRACER_TEXT);
  check(name, (side === 'module' ? m : s) !== '', 'the order still holds');
}

{
  const NATIVE = /^(react-native|@react-native-async-storage\/async-storage|expo-secure-store|expo-local-authentication)(\/|$)/;
  // The wallet provider is WalletContext.tsx and the hooks it is composed of (wallet-provider-source.mjs).
  const VAULT_FILES = ['src/wallet/storage.ts', 'src/wallet/store-keys.ts', 'src/wallet/biometric.ts', ...WALLET_PROVIDER_FILES];
  // Loading multisig-flow.ts loads nothing: its import closure (every file it imports at run time, and every file
  // those import) is the file itself, with no package. Its type imports are erased.
  const closureOf = (q) => q.importClosure(FLOW_FILE);
  const c = closureOf(appSource);
  check('multisig-flow.ts loads nothing at run time: its import closure is the file itself, with no package and no dynamic load',
    json(c.files) === json([FLOW_FILE]) && c.packages.length === 0 && c.dynamic.length === 0 && c.unresolved.length === 0, json(c));
  const helperImport = appSource.withOverlay({
    'src/screens/multisig/moved-call-mutant.ts': "import { readPhrase } from '../../wallet/storage';\nexport const moved = readPhrase;\n",
    [FLOW_FILE]: appSource.withCallInjected(FLOW_FILE, null, { importLine: "import { moved } from './moved-call-mutant';", statement: 'void moved;' }),
  });
  check('mutant caught: storage.ts imported by a new file that multisig-flow.ts imports', closureOf(helperImport).files.includes('src/wallet/storage.ts'));
  const nativeImport = appSource.withOverlay({ [FLOW_FILE]: `import { Alert } from 'react-native';\n${readApp(FLOW_FILE)}` });
  check('mutant caught: multisig-flow.ts importing react-native', closureOf(nativeImport).packages.some((p) => NATIVE.test(p.module)), json(closureOf(nativeImport).packages));
  // Every effect multisig-flow.ts uses comes in as a parameter (the list "multisig: multisig-flow.ts" names each
  // one); nothing it runs, in itself or in any app file it calls, reaches React Native, AsyncStorage, the secure
  // store, the device prompt's module or the key vault. The device prompt and signWith that the two signing steps
  // receive are handed on, as values, to the gated steps of wallet/multisig.ts; the check counts a value handed on as
  // reached, so the two names are not forbidden here, and section 3 ("no step calls the device prompt or signWith")
  // holds by behaviour that no step calls them.
  const rows = reachCheckRows(appSource, {
    label: 'multisig-flow.ts: no React Native, AsyncStorage, key vault, device prompt or signer',
    rel: FLOW_FILE,
    forbidden: (n) => NATIVE.test(n) || /^(readPhrase|loadMnemonic|mnemonicToSeed|readSecureItem|AsyncStorage|requireLocalAuth|afterDeviceApproval)$/.test(n),
    forbiddenFile: (f) => VAULT_FILES.includes(f),
    mutant: [
      { name: 'Alert', from: 'react-native', call: (n) => `${n}.alert('x')` },
      { name: 'requireLocalAuth', from: '../../wallet/biometric', call: (n) => `${n}('x')` },
      { name: 'readPhrase', from: '../../wallet/storage', call: (n) => `${n}('x')` },
    ],
    expected: blindSpotList('multisig: multisig-flow.ts'),
    listName: '"multisig: multisig-flow.ts"',
  });
  for (const [name, ok, detail] of rows) check(name, ok, detail);
}

console.log(`\ncheck-multisig-flow: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
