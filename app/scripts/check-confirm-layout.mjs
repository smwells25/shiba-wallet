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
//   - The rules every screen is held to (confirm-layout-kit.mjs), on made-up
//     review views: each condition that no screen's flow table shows by
//     itself finds its fault on a view that has it and nothing on the same
//     view without it (a warning, a failed simulation or a sentence that can
//     name a risk folded under "Details"; no "Details" or two; "Details"
//     handed more than its items; a summary that names another network than
//     the badge, or, on a screen that names its route's sending network, than
//     the route; the approval line folded; a view of the record before left
//     without its fee row).
//   - The copy of the kit that a mutant of the kit is run on: a copy with one
//     comment added is loaded in the kit's place and finds on the made-up
//     reviews what the kit on disk finds, so that a mutant of the kit is not
//     called caught because its copy could not be loaded.
//
// The review steps of each screen in the layout are held by the screen's own
// suites: check-confirm-layout-lend.mjs, check-confirm-layout-staking.mjs,
// check-confirm-layout-handle.mjs and the Bridge's four,
// check-confirm-layout-bridge.mjs to check-confirm-layout-bridge-4.mjs. All
// of them, this one included, run through confirm-layout-kit.mjs, whose
// header says what every screen is held to and how a suite runs.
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
import { FLOW_RERECORD_REL, KIT_REL, SOURCE_PHRASE_REL, json, runLayoutSuite } from './confirm-layout-kit.mjs';
import * as KIT_ON_DISK from './confirm-layout-kit.mjs';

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
// The rules every screen is held to, on made-up review views
// ---------------------------------------------------------------------------

/**
 * A made-up screen for the rows below: its review step has the key
 * "made-up-confirm", its approval line is Lend's, and one sentence of its own
 * stays at the head of its warnings. It has no flow table: the rows hand the
 * kit's rules a tree whose runs are the made-up views.
 */
const MADE_UP_RISK = 'A made-up sentence that can name a risk.';
const MADE_UP_SCREEN = {
  id: 'made-up',
  name: 'A made-up screen',
  keys: new Set(['made-up-confirm']),
  aaKey: 'made-up-aa-confirm',
  approvalKey: 'lend.aa.batch',
  warningLines: () => ({ texts: new Set([MADE_UP_RISK]), required: [] }),
};
/** The same screen with a summary that names the sending network of a route instead of the badge's. */
const MADE_UP_ROUTE_SCREEN = { ...MADE_UP_SCREEN, summaryNetwork: (v) => v.world.route ?? null };
const MADE_UP_RUN = 'a made-up review';

const piece = (type, props = {}) => ({ type, key: null, props });
/** A made-up review view: the Screen element with the review's key, then the pieces in the order a person meets them. */
const madeUpView = (pieces) => [{ type: 'Screen', key: 'made-up-confirm', props: {} }, ...pieces];
/** A tree whose only run draws the views given, with the world given (the made-up screen has no flow table). */
const madeUpTree = (views, world = {}) => ({ runsOf: async () => [{ name: MADE_UP_RUN, world, trace: [], views }] });

/**
 * A review with nothing wrong: the badge, one summary sentence that names its
 * network and the paying account, the fee, a warning above "Details",
 * "Details" handed only its theme, look and items, and the button. Each row
 * below changes one thing of it.
 */
function madeUpPieces({ badge = 'Base Sepolia', summary = 'You send 1 test ETH on Base Sepolia from your regular account.', fee = true, folded = [], details = 1, detailsProps = {} } = {}) {
  return [
    ...(badge === null ? [] : [piece('NetworkBadge', { label: badge })]),
    piece('ConfirmSummary', { text: summary }),
    ...(fee ? [piece('FeeTotalRow', { label: 'Max network fee', feeOrTotal: 21_000n, decimals: 18, symbol: 'test ETH' })] : []),
    piece('WarningBox', { children: 'The recipient is a contract.' }),
    ...Array.from({ length: details }, () => piece('ConfirmDetails', { theme: THEME, look: 'strong', items: [{ kind: 'row', label: 'Nonce', value: '7' }, ...folded], ...detailsProps })),
    piece('Button', { title: 'Send', disabled: false }),
  ];
}

/**
 * Each condition of the kit's rules that no screen's flow table shows by
 * itself, run on made-up review views: the view with the fault must give the
 * problem the condition is there to find, and the same view without the fault
 * must give none. The rules are taken from the kit of the tree, so a mutant of
 * the kit is run here.
 */
async function ruleKitViews(tree) {
  const kit = await tree.kit();
  const problems = [];
  const words = kit.approvalWords(MADE_UP_SCREEN);
  const failed = I18N.t('send.simulation.failed', { reason: 'execution reverted' });
  const view = (options) => madeUpView(madeUpPieces(options));
  const one = async (screen, options, world = {}) => (await kit.reviewsOf(madeUpTree([view(options)], world), screen))[0];
  const feeOrTotalFigure = await tree.evaluator().component('src/ui/fee-total-figure.ts', 'feeOrTotalFigure');
  const exact = `${feeOrTotalFigure({ feeOrTotal: 21_000n, decimals: 18 }).exact} test ETH`;
  // The record before holds a fee on both views of the made-up run.
  const figures = { [MADE_UP_SCREEN.id]: { views: { [MADE_UP_RUN]: { 0: [['Max network fee', exact]], 1: [['Max network fee', exact]] } } } };
  const route = { route: 'OP Sepolia' };
  // [what, the problems the rule gives, the words of the problem it must give (null: it must give none)]
  const ROWS = [
    ['the warnings rule on a review with nothing wrong', () => kit.ruleWarnings(madeUpTree([view()]), MADE_UP_SCREEN), null],
    ['the warnings rule on a review whose warning box\'s sentence is also folded under "Details"',
      () => kit.ruleWarnings(madeUpTree([view({ folded: [{ kind: 'text', text: 'The recipient is a contract.' }] })]), MADE_UP_SCREEN), 'a warning is folded under "Details"'],
    ['the warnings rule on a review whose failed simulation is folded under "Details"',
      () => kit.ruleWarnings(madeUpTree([view({ folded: [{ kind: 'text', text: failed }] })]), MADE_UP_SCREEN), 'a warning is folded under "Details"'],
    ['the warnings rule on a review whose sentence that can name a risk is folded under "Details"',
      () => kit.ruleWarnings(madeUpTree([view({ folded: [{ kind: 'text', text: MADE_UP_RISK }] })]), MADE_UP_SCREEN), 'a warning is folded under "Details"'],
    ['the fold rule on a review with nothing wrong', () => kit.ruleFold(madeUpTree([view()]), MADE_UP_SCREEN), null],
    ['the fold rule on a review with two "Details"', () => kit.ruleFold(madeUpTree([view({ details: 2 })]), MADE_UP_SCREEN), '2 "Details" drawn, not one'],
    ['the fold rule on a review with no "Details"', () => kit.ruleFold(madeUpTree([view({ details: 0 })]), MADE_UP_SCREEN), '0 "Details" drawn, not one'],
    ['the fold rule on a review whose "Details" is handed a title besides its theme, look and items',
      () => kit.ruleFold(madeUpTree([view({ detailsProps: { title: 'More' } })]), MADE_UP_SCREEN), '"Details" is handed title besides its theme, look and items'],
    ['the summary rule on a review with nothing wrong', async () => (await kit.summaryProblems(await one(MADE_UP_SCREEN), MADE_UP_SCREEN)).problems, null],
    ['the summary rule on a summary that names another network than the badge',
      async () => (await kit.summaryProblems(await one(MADE_UP_SCREEN, { summary: 'You send 1 test ETH on OP Sepolia from your regular account.' }), MADE_UP_SCREEN)).problems,
      'the summary does not name the network of the badge'],
    ['the summary rule on a review without a badge', async () => (await kit.summaryProblems(await one(MADE_UP_SCREEN, { badge: null }), MADE_UP_SCREEN)).problems,
      'the summary does not name the network of the badge'],
    ['the summary rule of a screen that names the sending network of its route, on a summary that names the route\'s and not the badge\'s',
      async () => (await kit.summaryProblems(await one(MADE_UP_ROUTE_SCREEN, { summary: 'You send 1 test ETH on OP Sepolia from your regular account.' }, route), MADE_UP_ROUTE_SCREEN)).problems, null],
    ['the summary rule of a screen that names the sending network of its route, on a summary that names the badge\'s and not the route\'s',
      async () => (await kit.summaryProblems(await one(MADE_UP_ROUTE_SCREEN, {}, route), MADE_UP_ROUTE_SCREEN)).problems,
      'the summary does not name the sending network of the route'],
    ['the summary rule of a screen that names the sending network of its route, on a review whose route is not known',
      async () => (await kit.summaryProblems(await one(MADE_UP_ROUTE_SCREEN, { summary: 'You send 1 test ETH on OP Sepolia from your regular account.' }), MADE_UP_ROUTE_SCREEN)).problems,
      'the summary does not name the sending network of the route'],
    ['the approval line on a review with nothing wrong', async () => kit.approvalLineProblems(await one(MADE_UP_SCREEN), MADE_UP_SCREEN, false), null],
    ['the approval line on a review whose approval line is folded under "Details"',
      async () => kit.approvalLineProblems(await one(MADE_UP_SCREEN, { folded: [{ kind: 'text', text: `${words}0.5 USDC for Aave’s Pool, (2) the supply.` }] }), MADE_UP_SCREEN, false),
      'the line that says the operation approves a contract is folded under "Details"'],
    ['the figures rule on two views that both hand the fee rule the fee the record before held',
      async () => kit.figuresProblems(tree, MADE_UP_SCREEN.id, await kit.reviewsOf(madeUpTree([view(), view()]), MADE_UP_SCREEN), figures), null],
    ['the figures rule on two views of which the second draws no fee row where the record before held one',
      async () => kit.figuresProblems(tree, MADE_UP_SCREEN.id, await kit.reviewsOf(madeUpTree([view(), view({ fee: false })]), MADE_UP_SCREEN), figures),
      '2 views of the record before show a fee or total; 1 views of the tree hand one to the fee rule'],
  ];
  for (const [what, run, want] of ROWS) {
    let got;
    try {
      got = await run();
    } catch (e) {
      got = [`the rule threw: ${e && e.message ? e.message : e}`];
    }
    if (want === null && got.length > 0) problems.push(`${what}: the rule finds ${json(got)}`);
    if (want !== null && !got.some((p) => p.includes(want))) problems.push(`${what}: the rule does not say ${json(want)} (it finds ${json(got)})`);
  }
  if (ROWS.length !== 18) problems.push(`${ROWS.length} rows run, not 18`);
  return problems;
}

/** The line of the kit after which the copy below gains a comment, and the comment. */
const KIT_COPY_ANCHOR = "export const KIT_REL = 'scripts/confirm-layout-kit.mjs';\n";
const KIT_COPY_COMMENT = '// A comment that changes nothing of what the kit does.\n';

/**
 * A mutant of the kit is run on a scratch copy of the kit. This rule makes
 * such a copy with nothing but a comment added, through the kit of the tree
 * (so that a mutant of the way a copy is made is run here), and requires
 * that the copy is loaded in the kit's place and that every row of the rule
 * above holds on it. A mutant of the kit that fails the rule above therefore
 * fails it for what its rows find, not because its copy could not be loaded.
 */
async function ruleKitCopy(tree) {
  const kit = await tree.kit();
  const planted = kit.plant({ edits: [[KIT_REL, KIT_COPY_ANCHOR, `${KIT_COPY_ANCHOR}${KIT_COPY_COMMENT}`]] });
  if (planted.error) return [`the copy could not be made: ${planted.error}`];
  let copy;
  try {
    copy = await planted.tree.kit();
  } catch (e) {
    return [`the copy of the kit could not be loaded: ${e && e.message ? e.message : e}`];
  }
  const problems = [];
  if (copy === kit || copy === KIT_ON_DISK) problems.push('the tree whose kit gained a comment is handed the kit it was made from, not the copy');
  for (const name of ['ruleWarnings', 'ruleFold', 'summaryProblems', 'approvalLineProblems', 'figuresProblems', 'reviewsOf', 'approvalWords']) {
    if (typeof copy[name] !== 'function') problems.push(`the copy of the kit has no ${name}`);
  }
  if (problems.length > 0) return problems;
  return (await ruleKitViews(planted.tree)).map((p) => `on the copy of the kit: ${p}`);
}

// ---------------------------------------------------------------------------
// The rules and the mutants
// ---------------------------------------------------------------------------

const RULE = {
  source: 'the phrase for the paying account is the reviewers\' table for every kind, named and unnamed, in English and Spanish, and a smart-account quote gives its kind',
  rowItem: 'a row folded under "Details" draws exactly what the Row of StakingViews draws, for 144 rows in English and Spanish',
  reRecord: 'the re-record mode refuses a step added, an argument, buttons or renders changed, a scenario gone or new, and accepts a change of drawing or headers alone',
  kitViews: 'the rules every screen is held to find a warning, a failed simulation or a sentence that can name a risk folded, no "Details" or two, "Details" handed more than its items, a summary naming another network than the badge or than its route, a folded approval line and a view that lost its fee row, each on a made-up review, and nothing on the same review without the fault',
  kitCopy: 'a copy of the kit with one comment added is loaded in the kit\'s place and finds on the made-up reviews what the kit on disk finds, so a mutant of the kit is not caught for a copy that cannot be loaded',
};
const RULES = [
  [RULE.source, ruleSource],
  [RULE.rowItem, ruleRowItem],
  [RULE.reRecord, ruleReRecord],
  [RULE.kitViews, ruleKitViews],
  [RULE.kitCopy, ruleKitCopy],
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
  // Each condition of the kit that no screen's flow table shows by itself, made blind.
  { id: 'kit-warnings-folded-blind', what: 'the warnings rule accepts a warning folded under "Details"', rules: [RULE.kitViews],
    edits: [[KIT_REL, 'if (warningTexts.has(text) || isFailure(text) || lines.texts.has(text)) problems.push(', 'if (false) problems.push(']] },
  { id: 'kit-fold-count-blind', what: 'the fold rule accepts any number of "Details"', rules: [RULE.kitViews],
    edits: [[KIT_REL, 'if (details.length !== 1) {', 'if (details.length < 0) {']] },
  { id: 'kit-fold-extra-blind', what: 'the fold rule accepts "Details" handed more than its items', rules: [RULE.kitViews],
    edits: [[KIT_REL, 'if (extra.length > 0) problems.push(', 'if (extra.length > 99) problems.push(']] },
  { id: 'kit-summary-badge-blind', what: 'the summary need not name the network of the badge', rules: [RULE.kitViews],
    edits: [[KIT_REL, 'if (!badge || !text.includes(badge.props.label)) problems.push(', 'if (false) problems.push(']] },
  { id: 'kit-summary-route-blind', what: 'the summary of a screen with a route need not name the route\'s sending network', rules: [RULE.kitViews],
    edits: [[KIT_REL, 'if (!network || !text.includes(network)) problems.push(', 'if (false) problems.push(']] },
  { id: 'kit-summary-route-ignored', what: 'the summary of a screen with a route is held to the badge\'s network instead', rules: [RULE.kitViews],
    edits: [[KIT_REL, 'if (screen.summaryNetwork) {', 'if (false) {']] },
  { id: 'kit-approval-folded-blind', what: 'the approval line may be folded under "Details"', rules: [RULE.kitViews],
    edits: [[KIT_REL, "for (const item of items) if ((item.text ?? '').startsWith(words)) problems.push(", 'for (const item of items) if (false) problems.push(']] },
  { id: 'kit-figures-count-blind', what: 'the figures rule does not count the views that hand a fee to the fee rule', rules: [RULE.kitViews],
    edits: [[KIT_REL, 'if (matched !== kept) problems.push(', 'if (false) problems.push(']] },
  // The way a copy of the kit is made.
  { id: 'kit-copy-unloadable', what: 'a copy of the kit keeps its imports beside the scratch file, where nothing is (it cannot be loaded)', rules: [RULE.kitCopy],
    edits: [[KIT_REL, "`${before}'${pathToFileURL(join(SCRIPTS_DIR, rel)).href}'`", "`${before}'./${rel}'`"]] },
  { id: 'kit-copy-not-used', what: 'a tree whose kit was changed is handed the kit on disk', rules: [RULE.kitCopy],
    edits: [[KIT_REL, "if (!(KIT_REL in overlay)) return import('./confirm-layout-kit.mjs');", "if (KIT_REL in overlay || true) return import('./confirm-layout-kit.mjs');"]] },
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
