// Entirely OFFLINE: mutants of the Send screen's send step that move the key
// read before the device prompt, one for every family and source, each held
// to the row NO KEY BEFORE THE DEVICE PROMPT of check-send-flow.mjs.
//
// check-send-flow.mjs holds every scenario of the current tree to the record
// (fixtures/send-trace-before.json) and holds the rows of the rules over every
// scenario; this suite plants each mutant in the part of the screen that holds
// its anchor (send-flow-rules.mjs overlayOf: here always the send step,
// src/screens/send/send-flow.ts) and requires the rule's problems in a
// scenario that sends for the family the mutant names and in none that sends
// only for another family. The families' scenarios are read from the record,
// which check-send-flow.mjs requires the current tree to give event for event.
//
// A mutant's verdict reads only the scenarios that send (its catch in those
// of its family, its harm in those of another) and, in any scenario, a load
// that fails. So each mutant is run on the scenarios that send, and no other,
// and section 3 holds why that reads every failed load too: each mutant
// changes the send step only, and none of its imports, so whether it loads
// is the same in every scenario; a send step that does not load stops every
// scenario; and a key mutant that does not load is a FAIL line.
//
//   0. The rules of the helper's stand-in React and loader, on which the
//      record rests (flow-trace-probe.mjs; each is a row of check-send-flow.mjs,
//      section 0). When one does not hold, the rest of this suite is not run.
//   1. The scenarios the mutants are run on: every scenario that sends.
//   2. The key read moved before the device prompt, for every family and
//      source (planted in send-flow.ts).
//   3. Why no other scenario is needed: each mutant leaves the send step's
//      imports as they are; a send step that does not load stops every
//      scenario; a key mutant that does not load is a FAIL line.
//   4. The verdict's other conditions, held on two made-up mutants: a change
//      that no scenario records is not counted as caught, and neither is a key
//      read moved for every regular-account family when only one is named.
//
// A mutant that cannot be built is a FAIL line, never a pass. A mutant that
// does not load is not a catch.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-send-flow-key-mutants.mjs

import ts from 'typescript';
import { check, failed, passed } from './harness.mjs';
import * as FLOW_TRACE from './flow-trace.mjs';
import { probeRows } from './flow-trace-probe.mjs';
import {
  BTC, EXPECTED_GATES, FLOW_FILE, MUTANT_PARTS, NO_KEY, PASSKEY_SEND_AT, PROMPT_AT, SCREEN_FILE, SENDS, SIGNET,
  json, keyProblems, overlayOf, plantedText, readApp, scenariosSending, sendsByFamily, theRecord, tracesOf,
} from './send-flow-rules.mjs';

console.log("check-send-flow-key-mutants: 0. the rules of the helper's stand-in React and loader, on which the record rests");
const RULES = await probeRows(FLOW_TRACE);
/** Whether the rows of the helper's rules all hold (and there is at least one). */
const rulesHold = (rows) => rows.length > 0 && rows.every(([, ok]) => ok);
check(`the helper's rules hold (${RULES.length}; each is a row of check-send-flow.mjs, section 0)`, rulesHold(RULES), RULES.filter(([, ok]) => !ok).map(([name]) => name).join('; '));
check('…mutant caught: a rule that does not hold, or no rule at all, is not taken as the rules holding', !rulesHold([...RULES, ['a planted rule', false, '']]) && !rulesHold([]));
if (!rulesHold(RULES)) {
  check('the mutants are planted only through a helper that keeps the rules above', false, 'the rest of this suite was not run');
  console.log(`\ncheck-send-flow-key-mutants: ${passed} passed, ${failed} failed`);
  process.exit(1);
}

console.log('\ncheck-send-flow-key-mutants: 1. the scenarios the mutants are run on');
const RECORD = theRecord();
const BY_FAMILY = sendsByFamily(RECORD);
/** The scenarios that send for a family, in the record. */
const scenariosOf = (...families) => scenariosSending(BY_FAMILY, ...families);
// Every scenario that sends for one of the families: the only scenarios a key mutant's verdict reads but for a load
// that fails.
const SENDING = scenariosOf(...Object.keys(EXPECTED_GATES));
{
  const sendsInRecord = Object.keys(RECORD).filter((n) => RECORD[n].some((e) => e[0] === 'call' && SENDS.includes(e[1])));
  /** Whether `names` are exactly the scenarios of the record that call a send. */
  const everySender = (names) => names.length > 0 && json([...names].sort()) === json([...sendsInRecord].sort());
  check(`the key mutants are run on every scenario that sends in the record (${SENDING.length} of ${Object.keys(RECORD).length}), each in one family or more`,
    everySender(SENDING), `${json(SENDING.length)} of ${json(sendsInRecord.length)}`);
  check('…mutant caught: the scenarios of one family left out of those the mutants are run on', !everySender(scenariosOf(...Object.keys(EXPECTED_GATES).filter((f) => f !== 'Dogecoin'))));
}

// ---- The key read moved before the device prompt, for every family and source (planted in send-flow.ts).
const EOA_SIGN_AT = '    const sent = await signWith(signChainId, quotedFrom, async (signer) => {';
const AA_SIGN_AT = "      const { userOpHash } = await signWith(route.params.chainId, quotedFrom, (signer) =>\n        sendAa(bundle, signer, quote, { kind: 'send', resend: resendFor(quote) }),\n      );";
const LATE_PROMPT = "{ const late = await requireLocalAuth('moved'); if (!late.ok) throw new Error(late.message); }";
/** The device prompt skipped for the family of `cond` and asked inside signWith (after the key) instead. */
const promptAfterKey = (cond, aa) => [
  [PROMPT_AT, `  const auth = (${cond}) ? { ok: true as const, gated: true } : await requireLocalAuth(`],
  aa
    ? [AA_SIGN_AT, `      const { userOpHash } = await signWith(route.params.chainId, quotedFrom, async (signer) => {\n        if (${cond}) ${LATE_PROMPT}\n        return sendAa(bundle, signer, quote, { kind: 'send', resend: resendFor(quote) });\n      });`]
    : [EOA_SIGN_AT, `${EOA_SIGN_AT}\n      if (${cond}) ${LATE_PROMPT}`],
];
/** Whether a key mutant in `overlay` is caught in a send of `families` and in no send of another family only. */
async function keyVerdict(overlay, families) {
  const traces = await tracesOf(overlay, SENDING);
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
  return { ok: hits.length > 0 && !loadError && elsewhere.length === 0, loadError, detail: loadError ?? elsewhere[0] ?? (hits.length === 0 ? `not caught in a send of the family: ${problems[0] ?? 'no prompt or key out of order in any scenario'}` : hits[0]) };
}
/** The import declarations of a part, as their texts. */
const importsOf = (rel, text) => ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  .statements.filter((st) => ts.isImportDeclaration(st)).map((st) => st.getText());
const MUTANTS = [];
async function keyMutant(what, pairs, families) {
  const { overlay, why, planted } = overlayOf(pairs);
  const name = `MUTANT (the key read moved before the device prompt: ${what}) [planted in ${plantedText(planted)}] fails "${NO_KEY.slice(0, 40)}…"`;
  if (overlay === null) {
    check(name, false, why);
    return;
  }
  MUTANTS.push({ what, overlay });
  const { ok, detail } = await keyVerdict(overlay, families);
  check(name, ok, detail);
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
// The passkey's path reads no key at all: a key read put before its send (the platform prompt) is caught.
await keyMutant('smart account, passkey (a key read on the path that reads none)',
  [[PASSKEY_SEND_AT, `      await signWith(route.params.chainId, quotedFrom, async () => undefined);\n${PASSKEY_SEND_AT}`]],
  ['smart account, passkey', 'smart account, passkey, token']);

// ---- Why the scenarios that send are enough: whether a key mutant loads does not depend on the scenario.
console.log('\ncheck-send-flow-key-mutants: 3. why the scenarios that send read every failed load');
{
  /** The mutants of `mutants` planted in another part than the send step, or that change an import of a part. */
  const notStepOnly = (mutants) => mutants
    .map(({ what, overlay }) => ({ what, parts: Object.keys(overlay), same: Object.entries(overlay).every(([rel, text]) => json(importsOf(rel, text)) === json(importsOf(rel, readApp(rel)))) }))
    .filter((c) => json(c.parts) !== json([FLOW_FILE]) || !c.same);
  check(`every key mutant (${MUTANTS.length}) is planted in the send step only and leaves its imports as they are, so it loads or fails the same in every scenario`,
    MUTANTS.length === 12 && notStepOnly(MUTANTS).length === 0, json(notStepOnly(MUTANTS)));
  const withImport = { what: 'a planted import', overlay: { [FLOW_FILE]: `import { moved } from './moved-call-mutant';\n${MUTANTS[0]?.overlay[FLOW_FILE] ?? ''}` } };
  const inScreen = { what: 'planted in the screen', overlay: { ...MUTANTS[0]?.overlay, [SCREEN_FILE]: `${readApp(SCREEN_FILE)}\n` } };
  check('…mutant caught: a key mutant that adds an import to the send step, or is planted in the screen too, fails the row above',
    notStepOnly([withImport]).length === 1 && notStepOnly([inScreen]).length === 1);
  // A send step that does not load (a statement cut short before the device prompt), in every scenario of the
  // record: each stops at its load.
  const notLoading = { [FLOW_FILE]: readApp(FLOW_FILE).replace(PROMPT_AT, `  const auth = await ;\n${PROMPT_AT}`) };
  const all = await tracesOf(notLoading);
  const stopped = Object.values(all).filter((t) => t.length === 1 && t[0][0] === 'error' && String(t[0][1]).startsWith('load:')).length;
  check(`a send step that does not load stops every scenario at its load, those that send and those that do not (${stopped} of ${Object.keys(all).length})`,
    MUTANT_PARTS.includes(FLOW_FILE) && notLoading[FLOW_FILE] !== readApp(FLOW_FILE) && stopped === Object.keys(RECORD).length && stopped === Object.keys(all).length, json(Object.values(all).find((t) => t.length !== 1)?.slice(0, 2)));
  // Judged for every family, so that no scenario counts as another family's and only the failed load refuses it.
  const { ok, loadError } = await keyVerdict(notLoading, Object.keys(EXPECTED_GATES));
  check('…MUTANT caught: a key mutant that does not load is a FAIL line when run on the scenarios that send', !ok && loadError !== undefined, loadError ?? 'passed');
}

// ---- The verdict's other two conditions, held on made-up mutants: a change that no scenario records is not a catch,
// and neither is a key read moved for other families as well as the one named.
console.log("\ncheck-send-flow-key-mutants: 4. the key mutants' verdict on a change that catches nothing, or too much");
{
  const unchanged = await keyVerdict(overlayOf([[PROMPT_AT, `  // A planted comment that changes nothing.\n${PROMPT_AT}`]]).overlay, ['Ethereum, regular account']);
  check("the key mutants' verdict: a planted change that no scenario records (a comment) is not counted as caught", !unchanged.ok && unchanged.loadError === undefined, unchanged.detail);
  const everyRegular = await keyVerdict(overlayOf(promptAfterKey("quote.kind !== 'aa'", false)).overlay, ['Ethereum, regular account']);
  check("the key mutants' verdict: a key read moved for other families too is not counted as caught for one of them", !everyRegular.ok && everyRegular.loadError === undefined, everyRegular.detail);
}

console.log(`\ncheck-send-flow-key-mutants: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
