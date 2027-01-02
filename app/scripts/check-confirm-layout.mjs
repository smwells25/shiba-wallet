// Entirely OFFLINE: the shared parts of the one confirm layout, which the
// review steps of every screen lean on.
//
//   - The phrase for the paying account (src/wallet/source-phrase.ts): every
//     kind of the reviewers' table, named and unnamed, in English and Spanish,
//     and the kind a smart-account quote gives.
//   - A confirm row folded under "Details" (src/ui/row-detail-item.ts):
//     drawn by ConfirmDetails, it draws exactly what the Row of
//     src/screens/StakingViews.tsx draws for the same row, case for case, in
//     both languages (both are taken from the tree by ui-pieces-eval.mjs and
//     drawn down to React Native's stand-ins).
//   - The re-record mode of the flow suites (flow-rerecord.mjs): it refuses a
//     step added, an argument changed and a scenario gone, and accepts a
//     change of drawing or of headers alone.
//
// The review steps of each screen in the layout are held by the screen's own
// suites: check-confirm-layout-lend.mjs, check-confirm-layout-staking.mjs and
// check-confirm-layout-handle.mjs. All of them, this one included, run
// through confirm-layout-kit.mjs, whose header says what every screen is
// held to and how a suite runs.
//
// What it cannot show: pixels, the native side, how TalkBack or VoiceOver
// read a confirm, and whether "Details" is drawn closed (that is
// ConfirmDetails' own, held by check-confirm-pieces.mjs).
//
// Every rule is shown to catch at least one planted mutant (MUTANTS below): a
// copy of a file with one change, which must make every rule the mutant
// names fail. A mutant whose anchor is not found exactly once is a FAIL
// line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-confirm-layout.mjs
//
// Commands:
//
//   --mutant <id>     run every rule on the tree with that one mutant planted
//                     (the mutants' own section is left out); the rules the
//                     mutant names must print FAIL lines
//   --list-mutants    print each mutant's id, the suite that plants it and
//                     the rules it must break

import { I18N, THEME, combinations, draw, inLanguage } from './ui-pieces-eval.mjs';
import { FLOW_RERECORD_REL, SOURCE_PHRASE_REL, json, runLayoutSuite } from './confirm-layout-kit.mjs';

const ROW_ITEM_REL = 'src/ui/row-detail-item.ts';
const LANGUAGES = ['en', 'es'];

// ---------------------------------------------------------------------------
// The phrase for the paying account
// ---------------------------------------------------------------------------

const SHORT = '0x5aAe…eAed';
const WATCHED = '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2';
/** The reviewers' table (R-confirm 2.2, with the CTO's answer for an account without a name): [source, English, Spanish]. */
const SOURCE_TABLE = [
  [{ kind: 'coin', account: 'Savings', shortAddress: SHORT }, 'Savings', 'Savings'],
  [{ kind: 'coin', account: null, shortAddress: SHORT }, SHORT, SHORT],
  [{ kind: 'coin', account: '  ', shortAddress: SHORT }, SHORT, SHORT],
  [{ kind: 'regular', account: 'Main account' }, 'your regular account (Main account)', 'tu cuenta normal (Main account)'],
  [{ kind: 'regular', account: null }, 'your regular account', 'tu cuenta normal'],
  [{ kind: 'regular', account: '' }, 'your regular account', 'tu cuenta normal'],
  [{ kind: 'smart', account: 'Main account' }, 'your smart account (Main account)', 'tu cuenta inteligente (Main account)'],
  [{ kind: 'smart', account: null }, 'your smart account', 'tu cuenta inteligente'],
  [{ kind: 'upgraded', account: 'Main account' }, 'your upgraded account (Main account)', 'tu cuenta mejorada (Main account)'],
  [{ kind: 'upgraded', account: null }, 'your upgraded account', 'tu cuenta mejorada'],
  [{ kind: 'recovered' }, 'your recovered smart account', 'tu cuenta inteligente recuperada'],
  [{ kind: 'multisig', name: 'Team safe' }, 'the multisig account Team safe', 'la cuenta de firma múltiple Team safe'],
  [{ kind: 'watched', address: WATCHED }, `the watched address ${WATCHED}`, `la dirección vigilada ${WATCHED}`],
];
/** smartAccountSource: [quote, account, the source it gives]. */
/** A quote's EIP-7702 field in the shape wallet/aa.ts sets it (AaSendQuote['eip7702']), present only for an account upgraded in place; the delegate is a made-up address. */
const UPGRADE = Object.freeze({ upgrade: false, delegate: `0x${'11'.repeat(20)}` });
const SMART_SOURCE_TABLE = [
  [{ eip7702: UPGRADE }, 'Main account', { kind: 'upgraded', account: 'Main account' }],
  [{ eip7702: { ...UPGRADE, upgrade: true }, recovered: true }, null, { kind: 'upgraded', account: null }],
  [{ recovered: true }, 'Main account', { kind: 'recovered' }],
  [{}, 'Main account', { kind: 'smart', account: 'Main account' }],
  [{ eip7702: undefined, recovered: false }, null, { kind: 'smart', account: null }],
];

async function ruleSource(tree) {
  const ev = tree.evaluator();
  const sourcePhrase = await ev.component(SOURCE_PHRASE_REL, 'sourcePhrase');
  const smartAccountSource = await ev.component(SOURCE_PHRASE_REL, 'smartAccountSource');
  const problems = [];
  for (const [source, en, es] of SOURCE_TABLE) {
    for (const [lang, want] of [['en', en], ['es', es]]) {
      const got = inLanguage(lang, () => sourcePhrase(source));
      if (got !== want) problems.push(`${json(source)} in ${lang}: ${json(got)}, the table says ${json(want)}`);
      if (/—|unknown|desconocid/.test(got)) problems.push(`${json(source)} in ${lang} says "—" or "unknown" inside a sentence: ${json(got)}`);
    }
  }
  for (const [quote, account, want] of SMART_SOURCE_TABLE) {
    const got = smartAccountSource(quote, account);
    if (json(got) !== json(want)) problems.push(`smartAccountSource(${json(quote)}, ${json(account)}) is ${json(got)}, not ${json(want)}`);
  }
  return problems;
}

// ---------------------------------------------------------------------------
// A row folded under "Details" and the Row it stands for
// ---------------------------------------------------------------------------

const ROW_CHOICES = {
  label: ['Network fee', 'Call 1 of 2'],
  value: ['Already deployed', '1.234567 USDC', '•••• USDC'],
  sub: ['omit', null, '4 bytes of calldata', 'Sponsored — you pay 0'],
  mono: ['omit', true, false],
  spoken: ['omit', 'From account: Main account, 0x5aAe…eAed'],
};

async function ruleRowItem(tree) {
  const ev = tree.evaluator();
  const Row = await ev.component('src/screens/StakingViews.tsx', 'Row');
  const detailItem = await ev.component('src/ui/ConfirmDetails.tsx', 'detailItem');
  const looks = await ev.component('src/ui/detail-row-looks.ts', 'detailRowLooks');
  const rowDetailItem = await ev.component(ROW_ITEM_REL, 'rowDetailItem');
  const element = (type, props) => ({ $$typeof: Symbol.for('react.transitional.element'), type, key: null, props });
  const problems = [];
  let cases = 0;
  for (const c of combinations(ROW_CHOICES)) {
    const given = Object.fromEntries(Object.entries(c).filter(([, v]) => v !== 'omit'));
    for (const lang of LANGUAGES) {
      cases += 1;
      const asRow = json(inLanguage(lang, () => draw(element(Row, { ...given, theme: THEME }))));
      const folded = json(inLanguage(lang, () => draw(detailItem(rowDetailItem(given, I18N.localize), 0, THEME, looks.strong))));
      if (asRow !== folded) problems.push(`${json(given)} in ${lang}: the Row draws ${asRow.slice(0, 300)}; folded it draws ${folded.slice(0, 300)}`);
    }
  }
  if (cases !== 288) problems.push(`${cases} cases drawn, not 288`);
  return problems;
}

// ---------------------------------------------------------------------------
// The re-record mode
// ---------------------------------------------------------------------------

async function ruleReRecord(tree) {
  const { reRecordDecision } = await tree.rerecord();
  const problems = [];
  const record = {
    one: [['call', 'a', [1]], ['view', { headers: ['Title'], buttons: ['Go'], renders: 1 }], ['drawn', [['Text', 'Title']]], ['call', 'b', ['x']]],
    two: [['view', { headers: [], buttons: ['Back'], renders: 1 }], ['drawn', [['Button', { title: 'Back' }]]]],
  };
  const copy = () => JSON.parse(json(record));
  const refused = (what, traces) => {
    const d = reRecordDecision(record, traces, 're-record');
    if (d.ok) problems.push(`the mode accepts ${what}`);
  };
  const accepted = (what, traces, changed) => {
    const d = reRecordDecision(record, traces, 're-record');
    if (!d.ok) problems.push(`the mode refuses ${what}: ${d.problem}`);
    else if (d.changed.length !== changed) problems.push(`the mode lists ${d.changed.length} view(s) drawn differently for ${what}, not ${changed}`);
  };
  accepted('the same traces', copy(), 0);
  const drawing = copy();
  drawing.one[2] = ['drawn', [['Text', { accessibilityRole: 'header' }, 'Title'], ['ConfirmSummary', { text: 'You send.' }]]];
  accepted('a change of drawing alone', drawing, 1);
  const header = copy();
  header.one[1] = ['view', { headers: [], buttons: ['Go'], renders: 1 }];
  accepted('a change of the headers alone', header, 0);
  const added = copy();
  added.one.splice(3, 0, ['call', 'c', []]);
  refused('a step added', added);
  const argument = copy();
  argument.one[3] = ['call', 'b', ['y']];
  refused("a step's argument changed", argument);
  const button = copy();
  button.two[0] = ['view', { headers: [], buttons: ['Back (disabled)'], renders: 1 }];
  refused("a view's buttons changed", button);
  const renders = copy();
  renders.two[0] = ['view', { headers: [], buttons: ['Back'], renders: 2 }];
  refused("a view's renders changed", renders);
  const gone = copy();
  delete gone.two;
  refused('a scenario gone', gone);
  const extra = { ...copy(), three: [['call', 'z', []]] };
  refused('a scenario that is not in the record', extra);
  // --add-scenarios: only new scenarios, run on the code the record was taken from.
  const add = (what, traces, ok) => {
    const d = reRecordDecision(record, traces, 'add-scenarios');
    if (d.ok !== ok) problems.push(`--add-scenarios ${ok ? 'refuses' : 'accepts'} ${what}${d.ok ? '' : `: ${d.problem}`}`);
  };
  add('a new scenario', { ...copy(), three: [['call', 'z', []]] }, true);
  add('a new scenario beside a recorded one drawn differently', { ...drawing, three: [['call', 'z', []]] }, false);
  add('no new scenario', copy(), false);
  add('a new scenario that ends in an error', { ...copy(), three: [['error', 'load: x']] }, false);
  return problems;
}

// ---------------------------------------------------------------------------
// The rules and the mutants
// ---------------------------------------------------------------------------

const RULE = {
  source: 'the phrase for the paying account is the reviewers\' table for every kind, named and unnamed, in English and Spanish, and a smart-account quote gives its kind',
  rowItem: 'a row folded under "Details" draws exactly what the Row of StakingViews draws, for 144 rows in English and Spanish',
  reRecord: 'the re-record mode refuses a step added, an argument, buttons or renders changed, a scenario gone or new, and accepts a change of drawing or headers alone',
};
const RULES = [
  [RULE.source, ruleSource],
  [RULE.rowItem, ruleRowItem],
  [RULE.reRecord, ruleReRecord],
];

const MUTANTS = [
  { id: 'source-unnamed-dash', what: 'an unnamed smart account named "—" inside the sentence', rules: [RULE.source],
    edits: [[SOURCE_PHRASE_REL, "return account === null ? t('send.token.fromSmart') : t('confirm.source.smart', { account });", "return t('confirm.source.smart', { account: account ?? '—' });"]] },
  { id: 'source-upgraded-as-smart', what: 'an upgraded account named as a smart account', rules: [RULE.source],
    edits: [[SOURCE_PHRASE_REL, "if (quote.eip7702) return { kind: 'upgraded', account };", "if (quote.eip7702) return { kind: 'smart', account };"]] },
  { id: 'row-item-value-spoken', what: 'a folded row with a spoken sentence whose value a screen reader still reads', rules: [RULE.rowItem],
    edits: [[ROW_ITEM_REL, "valueSpoken: spoken !== undefined ? { importantForAccessibility: 'no', accessibilityElementsHidden: true } : maskedSpokenProps(value),", 'valueSpoken: maskedSpokenProps(value),']] },
  { id: 'row-item-sub-untranslated', what: 'a folded row\'s sub line not translated', rules: [RULE.rowItem],
    edits: [[ROW_ITEM_REL, 'sub: row.sub ? localize(row.sub) : null,', 'sub: row.sub ?? null,']] },
  { id: 'rerecord-arguments-ignored', what: 'the re-record mode compares the events by their kind only', rules: [RULE.reRecord],
    edits: [[FLOW_RERECORD_REL, "      if (e[0] !== 'view' || e[1] === null || typeof e[1] !== 'object') return e;", "      if (e[0] !== 'view' || e[1] === null || typeof e[1] !== 'object') return [e[0]];"]] },
  { id: 'rerecord-steps-ignored', what: 'the re-record mode compares nothing but the views', rules: [RULE.reRecord],
    edits: [[FLOW_RERECORD_REL, "    .filter((e) => e[0] !== 'drawn')", "    .filter((e) => e[0] === 'view')"]] },
  { id: 'rerecord-gone-accepted', what: 'the re-record mode accepts a scenario gone', rules: [RULE.reRecord],
    edits: [[FLOW_RERECORD_REL, "  if (gone.length > 0) return { ok: false, problem: `scenario gone from the table: ${gone[0]}` };\n", ''],
      [FLOW_RERECORD_REL, '    for (const name of recorded) {\n      const d = firstEventDifference(stepsOf(', '    for (const name of recorded.filter((n) => n in traces)) {\n      const d = firstEventDifference(stepsOf(']] },
];

/** The shared parts as a layout definition (no screen): every mutant is planted by this suite. */
const SHARED_LAYOUT = {
  label: 'the shared parts of the layout',
  screen: null,
  RULES,
  MUTANTS,
  suites: [{ file: 'check-confirm-layout.mjs', rules: true, mutants: MUTANTS.map((m) => m.id) }],
};

await runLayoutSuite(SHARED_LAYOUT, 'check-confirm-layout.mjs');
