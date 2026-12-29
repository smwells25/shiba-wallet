// The WalletConnect approval path (the provider in
// src/wallet/WalletConnectContext.tsx, its host src/components/WcSheetHost.tsx
// and the approval sheet: src/components/WcApprovalSheet.tsx, the files of
// src/components/wc-approval-sheet/ and src/wallet/wc-approval.ts), OFFLINE,
// by behaviour: the path is run under Node by ./wc-approval-trace.mjs in every
// scenario that ./wc-approval-scenarios.mjs lists, and its record (every
// element drawn with its text and props, every press, every call into the
// stand-ins with its arguments, every alert, every answer to the dApp, every
// effect and every state made or lost) is compared with the record taken on
// the tree before the sheet was split into one file per kind of request
// (fixtures/wc-approval-record.json: each scenario's number of lines and the
// SHA-256 of its lines). The same record, scenario by scenario, means the
// split changed none of what the record holds.
//
// Pinned here:
//  - the sheet's files are exactly the ones wc-sheet-source.mjs lists (an
//    unlisted file of the folder is refused), and the trace loads exactly
//    those, the provider and the host;
//  - every scenario runs, none fails to run, and each one's record is the
//    record of before, byte for byte;
//  - the declarations that moved to modules of the wallet (the spending
//    limit's gate and question, the rule that decides whether a quoted
//    request may be approved and the types of the sheet's state, the app
//    lock's state) are, word for word, what they were in their old files;
//  - the app lock's state has one provider, the lock screen (LockGate.tsx),
//    and is made in one place (src/wallet/app-lock-state.ts);
//  - mutants, each of which must change the record of a named scenario: a
//    refusal of each kind of request dropped, a gate moved after the device
//    prompt, a kind drawn by another kind's file, a button wired to another
//    handler, a consent switch started on or its gate inverted, the identity
//    acknowledgement skipped, the lock no longer holding the approvals, the
//    spending gate skipped; and a control (a comment added) that must change
//    nothing.
//
// What the record cannot show is said in wc-approval-trace.mjs.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-wc-approval.mjs
//
// No device, no network.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { check, failed, passed } from './harness.mjs';
import { APP_ROOT } from './source-query.mjs';
import { WC_SHEET_FILES, WC_SHEET_FOLDER, wcSheetFileProblems } from './wc-sheet-source.mjs';
import { HOST_FILE, PROVIDER_FILE, runScenario, traceFiles, traceLines } from './wc-approval-trace.mjs';
import { approvalScenarios } from './wc-approval-scenarios.mjs';

const APP = APP_ROOT;
const FIXTURE = JSON.parse(readFileSync(join(APP, 'scripts', 'fixtures', 'wc-approval-record.json'), 'utf8'));
const digest = (lines) => createHash('sha256').update(lines.join('\n')).digest('hex');
const read = (rel) => readFileSync(join(APP, rel), 'utf8');
const json = JSON.stringify;

// ---------------------------------------------------------------------------
console.log('check-wc-approval: the sheet\'s files');
// ---------------------------------------------------------------------------
check(`every file under ${WC_SHEET_FOLDER} is listed in wc-sheet-source.mjs, and every listed file exists`,
  wcSheetFileProblems().length === 0, wcSheetFileProblems().join('; '));
{
  const withExtra = (root) => [...readdirSync(join(root, WC_SHEET_FOLDER)), 'ExtraBody.tsx'];
  const problems = wcSheetFileProblems(APP, withExtra);
  check('…mutant caught: a file of the folder that the list does not name is refused',
    problems.some((p) => p.includes(`${WC_SHEET_FOLDER}ExtraBody.tsx is not in WC_SHEET_FILES`)), json(problems));
}
check('the trace loads exactly the provider, the host and the listed files of the sheet',
  json([...traceFiles(APP)].sort()) === json([PROVIDER_FILE, HOST_FILE, ...WC_SHEET_FILES].sort()), json(traceFiles(APP)));

// ---------------------------------------------------------------------------
console.log('check-wc-approval: the record, scenario by scenario, against the record of before');
// ---------------------------------------------------------------------------
const scenarios = await approvalScenarios(APP);
const byName = new Map(scenarios.map((sc) => [sc.name, sc]));
const wanted = new Map(FIXTURE.scenarios.map(([name, count, sha]) => [name, { count, sha }]));
check(`the scenarios are the ${FIXTURE.scenarios.length} of the record of before, in its order`,
  json(scenarios.map((sc) => sc.name)) === json(FIXTURE.scenarios.map(([name]) => name)), json(scenarios.map((sc) => sc.name)));
const failedRun = (l) => l.startsWith('["run failed"') || l.startsWith('["unhandled rejection"');
const all = [];
for (const sc of scenarios) {
  const lines = traceLines(sc.name, await runScenario(APP, sc));
  all.push(...lines);
  const want = wanted.get(sc.name);
  check(`${sc.name}: ran, and its record (${lines.length} lines) is the record of before`,
    !lines.some(failedRun) && want !== undefined && lines.length === want.count && digest(lines) === want.sha,
    want === undefined ? 'not in the record of before' : `${lines.length} lines (before: ${want.count}), sha256 ${digest(lines).slice(0, 16)}… (before: ${want.sha.slice(0, 16)}…)`);
}
check(`the whole record (${all.length} lines) is the record of before`, all.length === FIXTURE.whole[0] && digest(all) === FIXTURE.whole[1],
  `${all.length} lines (before: ${FIXTURE.whole[0]})`);

// ---------------------------------------------------------------------------
console.log('check-wc-approval: the declarations that moved to modules of the wallet, word for word');
// ---------------------------------------------------------------------------
/** The modules that hold the moved declarations, with the names each holds. */
const MOVED = {
  'src/wallet/spending-gate.ts': ['spendingGateForQuote', 'confirmSpendingCheck'],
  'src/wallet/wc-approval.ts': ['txApprovalAllowed', 'TxQuoteState', 'SmartAccountOption', 'ConnectAs', 'MessageSigner', 'AaBundleLoader'],
  'src/wallet/app-lock-state.ts': ['LockStateContext', 'useAppLock'],
};
/** The SHA-256 of each top-level declaration of `text` named in `names` (its own text, a leading "export " taken off). */
function declarationDigests(rel, text, names) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = {};
  for (const st of sf.statements) {
    const declared = ts.isVariableStatement(st) ? st.declarationList.declarations.map((d) => d.name.getText(sf)) : st.name ? [st.name.getText(sf)] : [];
    for (const n of declared) {
      if (!names.includes(n)) continue;
      const own = st.getText(sf);
      out[n] = createHash('sha256').update(own.startsWith('export ') ? own.slice('export '.length) : own).digest('hex');
    }
  }
  return out;
}
const movedProblems = (textOf) => Object.entries(MOVED).flatMap(([rel, names]) => {
  const got = declarationDigests(rel, textOf(rel), names);
  return names.filter((n) => got[n] !== FIXTURE.moved[n]).map((n) => `${rel} ${n}: ${got[n] === undefined ? 'not found' : 'differs'}`);
});
check(`each of the ${Object.values(MOVED).flat().length} moved declarations (${Object.values(MOVED).flat().join(', ')}) is, word for word, what it was in its old file`,
  movedProblems(read).length === 0, movedProblems(read).join('; '));
{
  const GATE = 'src/wallet/spending-gate.ts';
  const mutated = read(GATE).replace("t('prompt.spending.over')", "t('prompt.spending.overX')");
  check('…mutant caught: the spending limit\'s question asked with another prompt key',
    mutated !== read(GATE) && movedProblems((rel) => (rel === GATE ? mutated : read(rel))).some((p) => p.startsWith(GATE)));
}

// ---------------------------------------------------------------------------
console.log('check-wc-approval: the app lock\'s state has one provider, the lock screen');
// ---------------------------------------------------------------------------
/** Every .ts and .tsx file under src, and App.tsx. */
function appFiles() {
  const out = ['App.tsx'];
  const walk = (rel) => {
    for (const name of readdirSync(join(APP, rel)).sort()) {
      const child = `${rel}/${name}`;
      if (statSync(join(APP, child)).isDirectory()) walk(child);
      else if (/\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(child);
    }
  };
  walk('src');
  return out;
}
const APP_FILES = appFiles();
/** The places that provide the lock's state and the places that make it: { providers: [rel], made: [rel] }. */
const lockStatePlaces = (textOf, files = APP_FILES) => ({
  providers: files.flatMap((rel) => Array((textOf(rel).match(/<LockStateContext\.Provider\b/g) ?? []).length).fill(rel)),
  made: files.flatMap((rel) => Array((textOf(rel).match(/\bLockStateContext\s*=\s*createContext\b/g) ?? []).length).fill(rel)),
});
const lockRule = (places) => json(places.providers) === json(['src/components/LockGate.tsx']) && json(places.made) === json(['src/wallet/app-lock-state.ts']);
{
  const places = lockStatePlaces(read);
  check('one provider of LockStateContext in the app, in src/components/LockGate.tsx; the context is made once, in src/wallet/app-lock-state.ts',
    lockRule(places), json(places));
  const BROWSER = 'src/screens/BrowserScreen.tsx';
  const second = `${read(BROWSER)}\nexport const SecondLock = () => <LockStateContext.Provider value={{ locked: false }}>{null}</LockStateContext.Provider>;\n`;
  check('…mutant caught: a second provider (one that says "not locked") in another screen',
    !lockRule(lockStatePlaces((rel) => (rel === BROWSER ? second : read(rel)))));
  const GATE = 'src/components/LockGate.tsx';
  const own = read(GATE).replace("import { LockStateContext } from '../wallet/app-lock-state';", "const LockStateContext = createContext<{ locked: boolean }>({ locked: false });");
  check('…mutant caught: the lock screen making a context of its own again',
    own !== read(GATE) && !lockRule(lockStatePlaces((rel) => (rel === GATE ? own : read(rel)))));
}

// ---------------------------------------------------------------------------
console.log('check-wc-approval: mutants of the path, each caught by the record of a named scenario');
// ---------------------------------------------------------------------------
/**
 * The overlay that makes each edit [from, to] in `rel` (each `from` written once in the file), or null when an
 * anchor is not there exactly once.
 */
const overlayOf = (rel, edits) => {
  let text = read(rel);
  for (const [from, to] of edits) {
    if (text.split(from).length !== 2) return null;
    text = text.replace(from, to);
  }
  return { [rel]: text };
};
/**
 * The overlay that moves the block of `rel` from the line holding `start` up to (not including) the line holding
 * `end` to just after `after`; null when an anchor is not there exactly once or the block would be empty.
 */
const moveOverlay = (rel, start, end, after) => {
  const text = read(rel);
  if ([start, end, after].some((a) => text.split(a).length !== 2)) return null;
  const from = text.lastIndexOf('\n', text.indexOf(start)) + 1;
  const to = text.lastIndexOf('\n', text.indexOf(end)) + 1;
  if (to <= from) return null;
  const block = text.slice(from, to);
  const rest = text.slice(0, from) + text.slice(to);
  const at = rest.indexOf(after) + after.length;
  return { [rel]: rest.slice(0, at) + block + rest.slice(at) };
};
/**
 * Whether the overlay changes the record of the named scenario: { changed, why }. A scenario that does not finish
 * within MUTANT_WAIT_MS (a step that waits for something the mutant never does) is a change too, and says so.
 */
const MUTANT_WAIT_MS = 30_000;
const changes = async (overlay, name) => {
  let timer = null;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), MUTANT_WAIT_MS);
  });
  const trace = await Promise.race([runScenario(APP, byName.get(name), overlay), late]);
  clearTimeout(timer);
  if (trace === null) return { changed: true, why: `the scenario did not finish within ${MUTANT_WAIT_MS / 1000} s` };
  const lines = traceLines(name, trace);
  const want = wanted.get(name);
  const changed = lines.length !== want.count || digest(lines) !== want.sha;
  return { changed, why: changed ? `${lines.length} lines (before: ${want.count}), another digest` : 'the record did not change' };
};

const SHEET = 'src/components/WcApprovalSheet.tsx';
const RULE = 'src/wallet/wc-approval.ts';
const FOLDER = (name) => `${WC_SHEET_FOLDER}${name}`;
const WATCH_ONLY = 'proposal refused: a watch-only account is active ("Not connected", before any device prompt)';
const STALE = 'personal_sign refused: stale after the device prompt (the account changed: "Request declined")';
const TYPED_NO_CONFIG = 'typed data, smart account refused: no configuration when signing ("…cannot sign. Reconnect the dApp.")';
const TYPED = 'typed data, regular account: its summary card, then signed';
const SIMULATION = 'transaction refused: the simulation failed, held until the override switch; the switch turned off again';
const SPENDING = 'transaction refused: the spending limit refused (before the device prompt)';
const SCAM = 'proposal from a dApp flagged as a scam: held until the identity acknowledgement, then approved';
const TYPED_SCAM = 'typed data from a dApp flagged as a scam: held until the identity acknowledgement';
const FEE_ROSE = 'transaction, smart account refused: the fee rose before the device prompt, then quoted again and approved';
const DEVICE_AUTH = "      const auth = await requireLocalAuth(promptTitle);\n      if (!auth.ok) {\n        Alert.alert('Not approved', auth.message);\n        return;\n      }\n";

const MUTANTS = [
  // A refusal of each kind of request dropped.
  ['a connection request: the watch-only refusal dropped', WATCH_ONLY, overlayOf(PROVIDER_FILE, [
    ["if (item.type === 'proposal' && activeAccount?.watchOnly) {", "if (item.type === 'proposal' && activeAccount?.watchOnly && false) {"]])],
  ['a message: a stale request no longer declined after the device prompt', STALE, overlayOf(PROVIDER_FILE, [
    ['      if (stale) {\n        // Release', '      if (stale && false) {\n        // Release']])],
  ['typed data on a smart account: the refusal of changed settings no longer answers the dApp', TYPED_NO_CONFIG, overlayOf(PROVIDER_FILE, [
    ["            await declineWith(\n              'The smart-account settings changed since this connection was made, so the ' +\n                'connected smart account cannot sign.",
      "            if (item.key) return;\n            await declineWith(\n              'The smart-account settings changed since this connection was made, so the ' +\n                'connected smart account cannot sign."]])],
  ['a batch on a regular account: no longer refused on the sheet', 'a batch on a regular account refused ("Batches are only served on smart-account connections.")', overlayOf(SHEET, [
    ["  if (!item.smart && item.parsed.kind !== 'transaction') {", '  if (false) {']])],
  ['a permission request on a regular account: no longer refused on the sheet', 'a permission request on a regular account refused ("Permission requests are served only on Kernel smart-account connections.")', overlayOf(SHEET, [
    ['    if (!item.smart || !permissionGrant) {', '    if (!permissionGrant) {']])],
  ['a smart account\'s transaction: the sender mismatch no longer refused', 'transaction, smart account refused: the configured smart account is another one (the sender mismatch)', overlayOf(SHEET, [
    ['        if (quote.sender.toLowerCase() !== smart.address.toLowerCase()) {', '        if (false) {']])],
  // The order of the gates.
  ['the watch-only refusal moved after the device prompt of a connection', WATCH_ONLY, moveOverlay(PROVIDER_FILE,
    '      // A proposal cannot be approved while a watch-only account is active:', '      const address = contextRef.current.address;',
    "        if (!auth.ok) {\n          Alert.alert('Not connected', auth.message);\n          return;\n        }\n")],
  ['the bundler\'s fee floor re-read after the device prompt', FEE_ROSE, moveOverlay(PROVIDER_FILE,
    "      // Smart-account operations: the bundler's fee floor is re-read BEFORE", '      const dapp = controller.dappName(item.event.topic);', DEVICE_AUTH)],
  ['the spending gate moved after the device prompt', SPENDING, moveOverlay(PROVIDER_FILE,
    '      // App-enforced spending limits (phase 12 item 3): after the eth_call /', "      // Smart-account operations: the bundler's fee floor is re-read BEFORE", DEVICE_AUTH)],
  ['the spending gate skipped', SPENDING, overlayOf(PROVIDER_FILE, [['!(await spendingGateForQuote({', '!(true || await spendingGateForQuote({']])],
  // A kind drawn by another kind's file, a button wired to another handler.
  ['typed data drawn by the message body', TYPED, overlayOf(FOLDER('RequestBody.tsx'), [
    ["  if (parsed.kind === 'personal_sign') {", "  if (parsed.kind === 'personal_sign' || parsed.kind === 'typed_data') {"]])],
  ['the typed-data Sign button wired to the reject handler', TYPED, overlayOf(FOLDER('TypedDataBody.tsx'), [
    ['title="Sign" onPress={onApprove}', 'title="Sign" onPress={onReject}']])],
  ['the connection\'s Reject button wired to the approve handler', 'proposal: rejected', overlayOf(FOLDER('ProposalBody.tsx'), [
    ['<Button title="Reject" variant="secondary" onPress={onReject} />', '<Button title="Reject" variant="secondary" onPress={() => onApprove(\'eoa\')} />']])],
  // The consent switches and their gates.
  // The switch's state is set off again whenever the inputs of the quote change, the first render included, so
  // the start value of useState is not what the sheet starts with (check-ui-pieces pins its text): the start that
  // the sheet shows is that reset.
  ['"Send anyway" started on (set on where each request\'s quote starts)', SIMULATION, overlayOf(SHEET, [
    ['    setOverrideSimulation(false);\n    setTxQuote(initialTxQuote(item, address, permissionGrant));', '    setOverrideSimulation(true);\n    setTxQuote(initialTxQuote(item, address, permissionGrant));']])],
  ['"Send anyway"\'s gate on the sheet inverted', SIMULATION, overlayOf(FOLDER('TransactionBody.tsx'), [
    ['(simulationFailed && !overrideSimulation)', '(simulationFailed && overrideSimulation)']])],
  ['"Send anyway"\'s gate in the rule of approval inverted', SIMULATION, overlayOf(RULE, [
    ['return txQuote.quote.simulation.ok || overrideSimulation;', 'return txQuote.quote.simulation.ok || !overrideSimulation;']])],
  ['the identity acknowledgement started on', SCAM, overlayOf(SHEET, [
    ['const [identityAck, setIdentityAck] = useState(false);', 'const [identityAck, setIdentityAck] = useState(true);']])],
  ['the identity gate inverted', SCAM, overlayOf(SHEET, [
    ['const identityLocked = !identityApprovalAllowed(item.identity, identityAck);', 'const identityLocked = identityApprovalAllowed(item.identity, identityAck);']])],
  ['the identity acknowledgement skipped (the approving buttons no longer held by it), seen on typed data', TYPED_SCAM, overlayOf(SHEET, [
    ['const approveLocked = identityLocked || !reach.allowed || earlierAnswerRunning;', 'const approveLocked = !reach.allowed || earlierAnswerRunning;']])],
  // The lock.
  ['the lock no longer holding the approvals', 'locked: nothing is shown and nothing can be pressed; unlocked: the request is shown', overlayOf(PROVIDER_FILE, [
    ["  const hold = locked || status !== 'ready';", "  const hold = status !== 'ready';"]])],
];
{
  // First, so that no mutant's run (one that does not finish is left behind) can touch it.
  const BODY = FOLDER('TransactionBody.tsx');
  const control = { [BODY]: `// A comment, nothing else.\n${read(BODY)}` };
  const name = 'transaction, regular account: loading, then ready, then approved and sent; the sent view, then Done';
  const c = await changes(control, name);
  check(`control: a comment added to the regular-account transaction's body changes nothing in the record of "${name}"`, !c.changed, c.why);
}
for (const [what, scenario, overlay] of MUTANTS) {
  let caught = false;
  let why = 'the anchor of the mutant is not in the file exactly once';
  if (overlay !== null) {
    try {
      const r = await changes(overlay, scenario);
      caught = r.changed;
      why = r.why;
    } catch (e) {
      why = `threw: ${e && e.message}`;
    }
  }
  check(`mutant caught: ${what} (scenario "${scenario}")`, caught, why);
}

console.log(`\ncheck-wc-approval: ${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
