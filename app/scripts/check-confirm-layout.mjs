// Entirely OFFLINE: the one confirm layout as the review steps of the screens
// use it, and the shared parts those screens lean on.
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
//   - Lend's review steps (src/screens/LendScreen.tsx, run by its flow table
//     lend-trace.mjs in every scenario): the order of the layout; nothing that
//     warns or asks under "Details"; the line that says a smart-account
//     operation also approves Aave's Pool kept above the fold, directly under
//     the summary; one "Details", handed only its items; the
//     summary sentence naming the network of the badge, the exact amount and
//     the paying account; the fee handed to the fee rule in the world's base
//     units, and the amount that leaves never; and every review step drawn as
//     the flow record holds it.
//   - Staking's review steps (src/screens/StakingScreen.tsx, run by its flow
//     table staking-trace.mjs in every scenario), held to the same order,
//     warnings, fold, summary and record rules as Lend's; besides: the plan's
//     notes and the bundler note of a smart account not deployed yet stay
//     above "Details" at the head of the warnings; the approval's Token and
//     Spender rows stay above the fee; the line that says a smart-account
//     operation also approves the staking contract is directly under the
//     summary and never folded; the fee and the worst-case total are handed
//     to the fee rule in the world's base units, and a smart account's deposit
//     note is directly under its fee.
//   - Handle's review steps (src/screens/HandleScreen.tsx, run by its flow
//     table handle-trace.mjs in every scenario), held to the same order,
//     warnings, fold and record rules; besides: on every view whose
//     transaction or operation gives a contract an allowance, the call line
//     that names the spender and the exact amount is above the fold, directly
//     under the summary (under the batch sentence when that is drawn) and
//     above the fee, and no other call line is; the table stands in for
//     Handle's own CallLines and Note (src/screens/HandleViews.tsx), so both
//     are also drawn for real, taken from the tree by ui-pieces-eval.mjs with
//     the props each view handed them: CallLines draws exactly the approval
//     lines, numbered as among all the step's lines, selectable and spoken,
//     and nothing else, and Note draws its text whole; the batch sentence of a smart
//     account's renewal is directly under the summary and never folded; the
//     secret note of the commitment stays above "Details"; a revoke, which
//     grants nothing, says in its summary that the approval is removed and
//     names the ENS registrar, with its call line folded; one summary
//     sentence naming the paying account where the step pays or prepares
//     (Handle's sentences name no network); on every register and renew view
//     the summary carries, with all six decimal places, the amount the step's
//     call line and the spending check are handed; the fee is handed to the
//     fee rule in the world's base units, a smart account's deposit note
//     directly under it.
//   - The figures, for every screen of the layout: on every view whose fee or
//     total is shortened, the amount that leaves is drawn exactly, above the
//     fee and above "Details"; and every fee or total row is handed the exact
//     figure the record held before the layout (fixtures/
//     confirm-figures-before.json, written by confirm-facts.mjs
//     --write-figures), which is the figure a press on a shortened row shows.
//
// What it cannot show: pixels, the native side, how TalkBack or VoiceOver
// read a confirm, and whether "Details" is drawn closed (that is
// ConfirmDetails' own, held by check-confirm-pieces.mjs; here a screen is
// held to handing it nothing but its theme, look and items).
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
//   --list-mutants    print each mutant's id and the rules it must break

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_ROOT, createSourceQuery } from './source-query.mjs';
import { I18N, THEME, combinations, createEvaluator, draw, inLanguage } from './ui-pieces-eval.mjs';
import * as LEND from './lend-trace.mjs';
import * as STAKING from './staking-trace.mjs';
import * as HANDLE from './handle-trace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, `.mutants-confirm-layout-${process.pid}`);
process.on('exit', () => rmSync(DIR, { recursive: true, force: true }));
const json = (v) => JSON.stringify(v);
const LANGUAGES = ['en', 'es'];

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? `\n      ${detail}` : ''}`);
  }
}

// ---------------------------------------------------------------------------
// The tree a run reads: the files on disk, with a mutant's texts in place
// ---------------------------------------------------------------------------

const FLOW_RERECORD_REL = 'scripts/flow-rerecord.mjs';
const SOURCE_PHRASE_REL = 'src/wallet/source-phrase.ts';
const ROW_ITEM_REL = 'src/ui/row-detail-item.ts';
const LEND_SCREEN_REL = 'src/screens/LendScreen.tsx';
const LEND_SUMMARY_REL = 'src/screens/lend/lend-summary.ts';
const LEND_RECORD_FILE = join(APP_ROOT, 'scripts', 'fixtures', 'lend-trace-before.json');
/** The exact fee and total figures the records held before the layout, written by confirm-facts.mjs --write-figures. */
const FIGURES_FILE = join(APP_ROOT, 'scripts', 'fixtures', 'confirm-figures-before.json');
const FEE_FIGURE_REL = 'src/ui/fee-total-figure.ts';
const STAKING_SCREEN_REL = 'src/screens/StakingScreen.tsx';
const STAKING_SUMMARY_REL = 'src/screens/staking/staking-summary.ts';
const STAKING_RECORD_FILE = join(APP_ROOT, 'scripts', 'fixtures', 'staking-trace-before.json');
const HANDLE_SCREEN_REL = 'src/screens/HandleScreen.tsx';
const HANDLE_SUMMARY_REL = 'src/screens/handle/handle-summary.ts';
const HANDLE_RECORD_FILE = join(APP_ROOT, 'scripts', 'fixtures', 'handle-trace-before.json');
/** Handle's own pieces, which its flow table stands in for: CallLines and Note are drawn from this file by the rules below. */
const HANDLE_VIEWS_REL = 'src/screens/HandleViews.tsx';
/** The engine package the code of HandleViews.tsx imports (through src/wallet/handle.ts), given to the evaluator as itself. */
const HANDLE_PACKAGES = ['@shiba-wallet/chains-evm'];

const diskText = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');
let scratch = 0;
const scratchDir = () => {
  const d = join(DIR, `t${(scratch += 1)}`);
  mkdirSync(d, { recursive: true });
  return d;
};

/** A tree: the texts that differ from the disk, by path inside the app, and what is read from it, made once. */
function treeOf(overlay) {
  const cache = new Map();
  const once = (key, make) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key);
  };
  const text = (rel) => overlay[rel] ?? diskText(rel);
  return {
    overlay,
    text,
    /** The app's code taken by ui-pieces-eval.mjs from this tree. */
    evaluator: () => once('ev', () => createEvaluator(createSourceQuery({ overlay }), scratchDir())),
    /**
     * The same, for the code of Handle's own views: the engine package it
     * imports is given as the real package (as confirm-facts.mjs gives it),
     * everything else is taken from this tree, a mutant's texts included.
     */
    handleEvaluator: () => once('ev-handle', async () => {
      const appRequire = createRequire(join(APP_ROOT, 'package.json'));
      const packages = Object.fromEntries(await Promise.all(HANDLE_PACKAGES.map(async (pkg) => [pkg, await import(pathToFileURL(appRequire.resolve(pkg)).href)])));
      return createEvaluator(createSourceQuery({ overlay }), scratchDir(), { packages });
    }),
    /** flow-rerecord.mjs of this tree, loaded from a scratch copy when a mutant changed it. */
    rerecord: () => once('rerecord', async () => {
      if (!(FLOW_RERECORD_REL in overlay)) return import('./flow-rerecord.mjs');
      const file = join(scratchDir(), 'flow-rerecord.mjs');
      writeFileSync(file, overlay[FLOW_RERECORD_REL]);
      return import(pathToFileURL(file).href);
    }),
    /** Every scenario of a screen's flow table run on this tree's screen files: [{ name, world, trace, views }]. */
    runsOf: (screen) => once(`runs-${screen.id}`, async () => {
      const table = screen.table;
      const worldRule = screen.worldRule;
      const screenOverlay = Object.fromEntries(Object.entries(overlay).filter(([rel]) => rel === table.SCREEN_FILE || rel.startsWith(table.SCREEN_FOLDER)));
      const runs = [];
      for (const [name, scenario] of Object.entries(table.scenarios())) {
        const views = [];
        const trace = await table.runScenario(scenario, { overlay: Object.keys(screenOverlay).length > 0 ? screenOverlay : null, onView: (els) => views.push(els) });
        runs.push({ name, world: { ...worldRule.defaults, ...(scenario.world ?? {}) }, trace, views });
      }
      return runs;
    }),
  };
}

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
// The review steps of a screen: what every screen of the layout is held to
// ---------------------------------------------------------------------------

const LEND_REVIEW_KEYS = new Set(['lend-approve', 'lend-confirm', 'lend-aa-confirm']);
const STAKING_REVIEW_KEYS = new Set(['staking-approve', 'staking-confirm', 'staking-aa-confirm']);
const HANDLE_REVIEW_KEYS = new Set(['handle-tx-confirm', 'handle-aa-confirm']);
/**
 * The screens laid out in the one layout: the flow table that runs each and
 * its world rule, its review steps, the smart-account step, its record, and
 * the string-table entry of the line that says a smart-account operation also
 * approves a contract. A screen may name the slot of a piece of its own
 * (`slot`, a slot or undefined) and the views on which nothing is left to fold
 * (`foldMayBeEmpty`).
 */
const SCREENS = {
  lend: { id: 'lend', name: 'Lend', table: LEND, worldRule: LEND.LEND_WORLD_RULE, keys: LEND_REVIEW_KEYS, aaKey: 'lend-aa-confirm', record: LEND_RECORD_FILE, approvalKey: 'lend.aa.batch' },
  staking: { id: 'staking', name: 'Staking', table: STAKING, worldRule: STAKING.STAKING_WORLD_RULE, keys: STAKING_REVIEW_KEYS, aaKey: 'staking-aa-confirm', record: STAKING_RECORD_FILE, approvalKey: 'staking.aa.batch' },
  handle: {
    id: 'handle', name: 'Handle', table: HANDLE, worldRule: HANDLE.HANDLE_WORLD_RULE, keys: HANDLE_REVIEW_KEYS, aaKey: 'handle-aa-confirm', record: HANDLE_RECORD_FILE, approvalKey: 'handle.renew.aaBatch',
    slot: (piece) => handleSlot(piece),
    foldMayBeEmpty: (v) => handleFoldMayBeEmpty(v),
  },
};
const FRAGMENT = String(Symbol.for('flow-trace.fragment'));
const CONTAINERS = new Set(['Screen', 'View', 'T', FRAGMENT]);
const WARNS = new Set(['LendReserveCard', 'ImportedKeyNotice', 'BalanceChangePreview', 'RiskWarnings', 'SpendingPolicyNotice', 'WarningBox']);
const SLOTS = ['the badge and title', 'the summary and the rows', 'the fee', 'what warns or asks', '"Details"', 'the buttons'];
const SPONSORED_LABEL = 'Network fee';

const textOf = (n) => {
  if (n === null || n === undefined || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join('');
  return textOf(n.props?.children);
};

/** The elements of a view a person meets in order: neither containers nor the inside of a Text. */
function piecesOfView(els) {
  const inner = new Set();
  const mark = (n) => {
    if (n === null || n === undefined || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(mark);
    inner.add(n);
    mark(n.props?.children);
  };
  for (const e of els) if (e.type === 'Text') mark(e.props?.children);
  return els.filter((e) => !CONTAINERS.has(String(e.type)) && !inner.has(e));
}

/** Every review view of every run of `screen`: { name, world, key, pieces, index }. */
async function reviewsOf(tree, screen) {
  const out = [];
  for (const run of await tree.runsOf(screen)) {
    run.views.forEach((els, index) => {
      const key = els.find((e) => e.type === 'Screen')?.key ?? null;
      if (screen.keys.has(key)) out.push({ name: run.name, world: run.world, key, pieces: piecesOfView(els), index });
    });
  }
  return out;
}
const lendReviews = (tree) => reviewsOf(tree, SCREENS.lend);

/** The words a line starts with when it says that the smart-account operation also approves a contract. */
const approvalWords = (screen) => I18N.t(screen.approvalKey, { amount: '\u0000', symbol: '\u0000', contract: '\u0000' }).split('\u0000')[0];
const lendApprovalWords = () => approvalWords(SCREENS.lend);

/**
 * The sentences of a review view that stay above "Details" at the head of the
 * warnings because they can name a risk: on Staking the plan's notes (as the
 * outcome card's plan holds them) and the bundler note on a smart account that
 * is not deployed yet; on Handle the secret note of the commitment. Lend has
 * none (its reserve card is a warning of its own).
 */
function warningLines(screen, v) {
  if (screen.id === 'handle') return handleWarningLines(v);
  if (screen.id !== 'staking') return { texts: new Set(), required: [] };
  const plan = v.pieces.find((p) => p.type === 'StakeOutcomeCard')?.props.plan ?? null;
  const notes = plan?.notes ?? [];
  const kernel = I18N.t('aa.kernelNote.alchemy');
  const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
  const title = v.pieces.find((p) => p.type === 'Text' && p.props.accessibilityRole === 'header');
  const deploys = items.some((i) => i.kind === 'row' && i.value === 'Will deploy with this operation') && textOf(title).includes('kernel-v3.3');
  return { texts: new Set([...notes, kernel]), required: [...(deploys ? [kernel] : []), ...(v.key === 'staking-approve' ? [] : notes)] };
}

/**
 * The slot of each piece of a review view (an index of SLOTS), or a problem.
 * A sentence directly under the summary that says the operation also approves
 * a contract is one of the lines a person checks (slot S); a sentence of
 * `warnTexts` is at the head of the warnings (slot W).
 */
function slotOf(piece, seenSummary, seenDetails, previous, words, warnTexts = new Set()) {
  const type = String(piece.type);
  if (type === 'NetworkBadge') return 0;
  if (type === 'ConfirmSummary' || type === 'StakeOutcomeCard') return 1;
  if (type === 'FeeTotalRow' || type === 'AaDepositNote') return 2;
  if (type === 'Row') return piece.props.label === SPONSORED_LABEL ? 2 : 1;
  if (WARNS.has(type)) return 3;
  if (type === 'ConfirmDetails') return 4;
  if (type === 'Button' || type === 'PrePromptCheckNote' || type === 'ActivityIndicator') return 5;
  if (type === 'Text') {
    if (!seenSummary) return 0;
    if (previous?.type === 'ConfirmSummary' && textOf(piece).startsWith(words)) return 1;
    if (seenDetails) return 5;
    if (warnTexts.has(textOf(piece))) return 3;
    return `a sentence between the summary and "Details": ${json(textOf(piece))}`;
  }
  return `a piece this suite has no slot for: ${type}`;
}

async function ruleOrder(tree, screen) {
  const problems = [];
  const words = approvalWords(screen);
  for (const v of await reviewsOf(tree, screen)) {
    let last = 0;
    let seenSummary = false;
    let seenDetails = false;
    const { texts } = warningLines(screen, v);
    for (const p of v.pieces) {
      const own = screen.slot?.(p);
      const slot = own !== undefined ? own : slotOf(p, seenSummary, seenDetails, v.pieces[v.pieces.indexOf(p) - 1], words, texts);
      if (typeof slot === 'string') {
        problems.push(`"${v.name}" (${v.key}): ${slot}`);
        break;
      }
      if (slot < last) {
        problems.push(`"${v.name}" (${v.key}): ${String(p.type)} (${SLOTS[slot]}) is drawn after ${SLOTS[last]}`);
        break;
      }
      last = slot;
      if (p.type === 'ConfirmSummary') seenSummary = true;
      if (p.type === 'ConfirmDetails') seenDetails = true;
    }
  }
  return problems;
}

async function ruleWarnings(tree, screen) {
  const problems = [];
  // The failed simulation's sentence: Staking's and Lend's, and Handle's (the Send screen's).
  const failed = ['staking.simulation.failed', 'send.simulation.failed'].map((k) => I18N.t(k, { reason: '\u0000' }).split('\u0000')[0]);
  const isFailure = (text) => failed.some((w) => text.startsWith(w));
  for (const v of await reviewsOf(tree, screen)) {
    const at = v.pieces.findIndex((p) => p.type === 'ConfirmDetails');
    const details = v.pieces[at];
    const warns = v.pieces.map((p, i) => [p, i]).filter(([p]) => WARNS.has(String(p.type)));
    for (const [p, i] of warns) if (at >= 0 && i > at) problems.push(`"${v.name}" (${v.key}): ${String(p.type)} is drawn after "Details"`);
    const warningTexts = new Set(warns.filter(([p]) => p.type === 'WarningBox').map(([p]) => textOf(p)));
    const lines = warningLines(screen, v);
    for (const item of details?.props.items ?? []) {
      const text = item.text ?? `${item.label ?? ''} ${item.value ?? ''}`;
      if (warningTexts.has(text) || isFailure(text) || lines.texts.has(text)) problems.push(`"${v.name}" (${v.key}): a warning is folded under "Details": ${json(text)}`);
    }
    // The sentences that can name a risk are drawn, each above "Details".
    const above = v.pieces.slice(0, at >= 0 ? at : v.pieces.length).filter((p) => p.type === 'Text' || p.type === 'Note').map((p) => (p.type === 'Note' ? p.props.text : textOf(p)));
    for (const text of lines.required) if (!above.includes(text)) problems.push(`"${v.name}" (${v.key}): a sentence that can name a risk is not drawn above "Details": ${json(text.slice(0, 80))}`);
    // The press that signs is refused only for a failed simulation: its warning is then above the fold.
    const primary = v.pieces.find((p) => p.type === 'Button');
    if (primary?.props.disabled === true && v.key !== screen.aaKey && ![...warningTexts].some(isFailure)) {
      problems.push(`"${v.name}" (${v.key}): the press is refused and no warning above "Details" says why`);
    }
  }
  return problems;
}

async function ruleFold(tree, screen) {
  const problems = [];
  for (const v of await reviewsOf(tree, screen)) {
    const details = v.pieces.filter((p) => p.type === 'ConfirmDetails');
    if (details.length === 0 && screen.foldMayBeEmpty?.(v)) continue;
    if (details.length !== 1) {
      problems.push(`"${v.name}" (${v.key}): ${details.length} "Details" drawn, not one`);
      continue;
    }
    const extra = Object.keys(details[0].props).filter((k) => !['theme', 'look', 'items'].includes(k));
    if (extra.length > 0) problems.push(`"${v.name}" (${v.key}): "Details" is handed ${extra.join(', ')} besides its theme, look and items`);
    if (!Array.isArray(details[0].props.items) || details[0].props.items.length === 0) problems.push(`"${v.name}" (${v.key}): "Details" holds no items`);
  }
  return problems;
}

/** One summary sentence naming the network of the badge and the paying account as the folded account row names it; the problems, and the sentence. */
async function summaryProblems(v, screen) {
  const { sourcePhrase } = await import(pathToFileURL(join(APP_ROOT, SOURCE_PHRASE_REL)).href);
  const summaries = v.pieces.filter((p) => p.type === 'ConfirmSummary');
  if (summaries.length !== 1) return { problems: [`"${v.name}" (${v.key}): ${summaries.length} summary sentences, not one`], text: null };
  const problems = [];
  const text = summaries[0].props.text;
  const badge = v.pieces.find((p) => p.type === 'NetworkBadge');
  if (!badge || !text.includes(badge.props.label)) problems.push(`"${v.name}" (${v.key}): the summary does not name the network of the badge (${badge?.props.label}): ${json(text)}`);
  // The paying account, as the folded account row names it ("—" when it has no name).
  const accountRow = (v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? []).find((i) => i.kind === 'row' && /^(From account|Owner account \(signs\))$/.test(i.label));
  const name = accountRow && accountRow.value !== '—' ? accountRow.value : null;
  const source = v.key === screen.aaKey ? { kind: 'smart', account: name } : { kind: 'regular', account: name };
  const phrase = sourcePhrase(source);
  if (!text.includes(phrase)) problems.push(`"${v.name}" (${v.key}): the summary does not name the paying account as ${json(phrase)}: ${json(text)}`);
  return { problems, text };
}

/** The line that says a smart-account operation also approves a contract: never folded, directly under the summary when the operation approves, nowhere else. */
function approvalLineProblems(v, screen, approves) {
  const problems = [];
  const words = approvalWords(screen);
  const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
  for (const item of items) if ((item.text ?? '').startsWith(words)) problems.push(`"${v.name}" (${v.key}): the line that says the operation approves a contract is folded under "Details"`);
  const at = v.pieces.findIndex((p) => p.type === 'ConfirmSummary');
  const next = v.pieces[at + 1];
  const shown = next?.type === 'Text' && textOf(next).startsWith(words);
  if (approves && !shown) problems.push(`"${v.name}" (${v.key}): the operation approves a contract and the line that says so is not directly under the summary`);
  if (!approves && v.pieces.some((p) => p.type === 'Text' && textOf(p).startsWith(words))) problems.push(`"${v.name}" (${v.key}): the approval line is shown on a review that approves nothing`);
  return problems;
}

async function ruleRecord(tree, screen) {
  const { reRecordDecision } = await import('./flow-rerecord.mjs');
  const record = JSON.parse(readFileSync(screen.record, 'utf8')).scenarios;
  const traces = Object.fromEntries((await tree.runsOf(screen)).map((r) => [r.name, r.trace]));
  const d = reRecordDecision(record, traces, 're-record');
  if (!d.ok) return [`--re-record would refuse this tree: ${d.problem}`];
  return d.changed.map((c) => `"${c.scenario}" view ${c.view} is not drawn as the record holds it: ${c.first.slice(0, 300)}`);
}

// ---------------------------------------------------------------------------
// Lend's review steps
// ---------------------------------------------------------------------------

const ruleLendOrder = (tree) => ruleOrder(tree, SCREENS.lend);
const ruleLendWarnings = (tree) => ruleWarnings(tree, SCREENS.lend);
const ruleLendFold = (tree) => ruleFold(tree, SCREENS.lend);
const ruleLendRecord = (tree) => ruleRecord(tree, SCREENS.lend);

async function ruleLendSummary(tree) {
  const problems = [];
  const numbers = (text) => text.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const v of await lendReviews(tree)) {
    const s = await summaryProblems(v, SCREENS.lend);
    problems.push(...s.problems);
    if (s.text === null) continue;
    const text = s.text;
    // The exact amount: the approval's, as its button says it, or the amount row's, every figure of it.
    const amountFrom = v.key === 'lend-approve'
      ? v.pieces.find((p) => p.type === 'Button')?.props.title ?? ''
      : v.pieces.find((p) => p.type === 'Row')?.props.value ?? '';
    const figures = numbers(amountFrom);
    if (figures.length === 0) problems.push(`"${v.name}" (${v.key}): no amount found to hold the summary to (${json(amountFrom)})`);
    for (const f of figures) if (!new RegExp(`(^|[^\\d.])${f.replace('.', '\\.')}($|[^\\d])`).test(text)) problems.push(`"${v.name}" (${v.key}): the summary does not give the amount ${f} exactly: ${json(text)}`);
  }
  return problems;
}

async function ruleLendFee(tree) {
  const problems = [];
  for (const v of await lendReviews(tree)) {
    const amounts = LEND.LEND_WORLD_RULE.confusables(v.world).amount;
    const fees = v.pieces.filter((p) => p.type === 'FeeTotalRow');
    const sponsored = v.pieces.filter((p) => p.type === 'Row' && p.props.label === SPONSORED_LABEL);
    const where = `"${v.name}" (${v.key})`;
    if (fees.length + sponsored.length !== 1) {
      problems.push(`${where}: ${fees.length} fee rows and ${sponsored.length} sponsored rows, not one fee`);
      continue;
    }
    if (v.key === 'lend-aa-confirm' && v.world.sponsored) {
      if (sponsored.length !== 1 || sponsored[0].props.value !== 'Sponsored — you pay 0') problems.push(`${where}: a sponsored operation does not say "Sponsored — you pay 0"`);
      continue;
    }
    if (fees.length !== 1) {
      problems.push(`${where}: the fee is not handed to the fee rule`);
      continue;
    }
    const fee = fees[0].props;
    const want = v.key === 'lend-aa-confirm' ? amounts.smartAccountFee : amounts.longFee ?? amounts.preparedFee;
    if (fee.feeOrTotal !== want) problems.push(`${where}: the fee rule is handed ${String(fee.feeOrTotal)}, not the world's fee ${String(want)}`);
    if (fee.decimals !== 18) problems.push(`${where}: the fee rule is handed ${fee.decimals} decimals, not 18`);
    const symbolLabel = I18N.t('send.row.maxFeePaidIn', { symbol: fee.symbol });
    if (v.key !== 'lend-aa-confirm' && fee.label !== symbolLabel) problems.push(`${where}: the fee is labelled ${json(fee.label)}, not ${json(symbolLabel)}`);
    const deposit = v.pieces.find((p) => p.type === 'AaDepositNote');
    if (v.key === 'lend-aa-confirm' && (!deposit || deposit.props.symbol !== fee.symbol)) problems.push(`${where}: the fee's symbol ${json(fee.symbol)} is not the deposit note's`);
    if (v.key !== 'lend-approve') {
      const row = v.pieces.find((p) => p.type === 'Row');
      const words = [I18N.t('lend.confirm.supplying'), I18N.t('lend.confirm.withdrawing')];
      if (!row || !words.includes(row.props.label)) problems.push(`${where}: the amount that leaves is not a Row of its own before the fee`);
    }
  }
  return problems;
}

async function ruleLendApprovalLine(tree) {
  const problems = [];
  for (const v of await lendReviews(tree)) {
    const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
    // An operation that approves the Pool has two calls: the approval and the supply.
    const approves = v.key === 'lend-aa-confirm' && items.filter((i) => i.kind === 'row' && /^Call \d+ of 2$/.test(i.label)).length === 2;
    problems.push(...approvalLineProblems(v, SCREENS.lend, approves));
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Staking's review steps
// ---------------------------------------------------------------------------

const stakingReviews = (tree) => reviewsOf(tree, SCREENS.staking);
const ruleStakingOrder = (tree) => ruleOrder(tree, SCREENS.staking);
const ruleStakingWarnings = (tree) => ruleWarnings(tree, SCREENS.staking);
const ruleStakingFold = (tree) => ruleFold(tree, SCREENS.staking);
const ruleStakingRecord = (tree) => ruleRecord(tree, SCREENS.staking);

async function ruleStakingSummary(tree) {
  const problems = [];
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  for (const v of await stakingReviews(tree)) {
    const s = await summaryProblems(v, SCREENS.staking);
    problems.push(...s.problems);
    if (s.text === null) continue;
    // The exact amount, every decimal place: the approval's (the token amount typed), or what the outcome card says is sent.
    const amounts = STAKING.STAKING_WORLD_RULE.confusables(v.world).amount;
    const sent = v.pieces.find((p) => p.type === 'StakeOutcomeCard')?.props.plan?.youSend ?? null;
    const exact = v.key === 'staking-approve'
      ? formatUnits(amounts.typedToken, 18, 18)
      : sent ? formatUnits(sent.amount, sent.decimals, sent.decimals) : null;
    if (exact !== null && !new RegExp(`(^|[^\\d.])${exact.replace('.', '\\.')}($|[^\\d])`).test(s.text)) problems.push(`"${v.name}" (${v.key}): the summary does not give the amount ${exact} exactly: ${json(s.text)}`);
  }
  return problems;
}

async function ruleStakingFee(tree) {
  const problems = [];
  for (const v of await stakingReviews(tree)) {
    const amounts = STAKING.STAKING_WORLD_RULE.confusables(v.world).amount;
    const fees = v.pieces.filter((p) => p.type === 'FeeTotalRow');
    const sponsored = v.pieces.filter((p) => p.type === 'Row' && p.props.label === SPONSORED_LABEL);
    const where = `"${v.name}" (${v.key})`;
    if (v.key === 'staking-aa-confirm') {
      if (v.world.sponsored) {
        if (fees.length !== 0 || sponsored.length !== 1 || sponsored[0].props.value !== 'Sponsored — you pay 0') problems.push(`${where}: a sponsored operation does not say "Sponsored — you pay 0" as its one fee`);
        continue;
      }
      if (fees.length !== 1 || sponsored.length !== 0) {
        problems.push(`${where}: ${fees.length} fee rows and ${sponsored.length} sponsored rows, not one fee handed to the fee rule`);
        continue;
      }
      const fee = fees[0].props;
      if (fee.feeOrTotal !== amounts.smartAccountFee || fee.decimals !== 18) problems.push(`${where}: the fee rule is handed ${String(fee.feeOrTotal)} with ${fee.decimals} decimals, not the world's fee ${String(amounts.smartAccountFee)} with 18`);
      const at = v.pieces.indexOf(fees[0]);
      const deposit = v.pieces[at + 1];
      if (deposit?.type !== 'AaDepositNote' || deposit.props.symbol !== fee.symbol) problems.push(`${where}: the deposit note is not directly under the fee, with the fee's symbol ${json(fee.symbol)}`);
      continue;
    }
    // A regular account: the fee, and (when the transaction sends the network's coin) the worst-case total, both through the fee rule in the world's base units.
    const plan = v.pieces.find((p) => p.type === 'StakeOutcomeCard')?.props.plan ?? null;
    const value = v.key === 'staking-approve' ? 0n : plan?.main?.value ?? 0n;
    const symbol = fees[0]?.props.symbol;
    const want = [{ label: I18N.t('send.row.maxFeePaidIn', { symbol }), feeOrTotal: amounts.longFee ?? amounts.preparedFee }];
    if (value > 0n) want.push({ label: I18N.localize('Total (worst case)'), feeOrTotal: value + (amounts.longTotalExtra ?? amounts.preparedTotalExtra) });
    const got = fees.map((f) => ({ label: f.props.label, feeOrTotal: f.props.feeOrTotal }));
    const same = got.length === want.length && got.every((g, i) => g.label === want[i].label && g.feeOrTotal === want[i].feeOrTotal);
    if (!same || sponsored.length !== 0) problems.push(`${where}: the fee rule is handed ${json(got.map((g) => [g.label, String(g.feeOrTotal)]))}, not ${json(want.map((w) => [w.label, String(w.feeOrTotal)]))}`);
    if (fees.some((f) => f.props.decimals !== 18)) problems.push(`${where}: the fee rule is handed decimals other than 18`);
  }
  return problems;
}

async function ruleStakingApproval(tree) {
  const problems = [];
  for (const v of await stakingReviews(tree)) {
    const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
    // A smart-account operation approves the staking contract when its plan has an approval and it holds more than one call.
    const plan = v.pieces.find((p) => p.type === 'StakeOutcomeCard')?.props.plan ?? null;
    const approves = v.key === 'staking-aa-confirm' && plan?.approval != null && items.filter((i) => i.kind === 'row' && /^Call \d+ of \d+$/.test(i.label)).length > 1;
    problems.push(...approvalLineProblems(v, SCREENS.staking, approves));
    // The regular approval: the token and the spender are rows a person checks, above the fee, never folded.
    if (v.key === 'staking-approve') {
      const fee = v.pieces.findIndex((p) => p.type === 'FeeTotalRow');
      for (const label of ['Token', 'Spender']) {
        const at = v.pieces.findIndex((p) => p.type === 'Row' && p.props.label === label);
        if (at < 0 || (fee >= 0 && at > fee)) problems.push(`"${v.name}" (${v.key}): the ${label} row is not drawn above the fee`);
        if (items.some((i) => i.label === label)) problems.push(`"${v.name}" (${v.key}): the ${label} row is folded under "Details"`);
      }
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// The figures: a fee or a total may be shortened, the amount that leaves never
// ---------------------------------------------------------------------------

/**
 * Every FeeTotalRow of a screen's review views is handed the exact figure the
 * record held before the layout: for each view that draws one, the labels in
 * order and, for each, the exact text of fee-total-figure.ts (the figure a
 * press on a shortened row shows, as check-confirm-pieces.mjs holds) with the
 * symbol, equal to the Row of the record before; and no view of the record
 * before that had such a Row is left without its FeeTotalRow.
 */
async function figuresProblems(tree, screenId, reviews) {
  const fixture = JSON.parse(readFileSync(FIGURES_FILE, 'utf8'))[screenId];
  if (!fixture) return [`the figures of the record before hold no part for ${screenId}`];
  const figure = await tree.evaluator().component(FEE_FIGURE_REL, 'feeOrTotalFigure');
  const problems = [];
  let matched = 0;
  for (const v of reviews) {
    const rows = v.pieces.filter((p) => p.type === 'FeeTotalRow');
    if (rows.length === 0) continue;
    const where = `"${v.name}" view ${v.index} (${v.key})`;
    const want = fixture.views[v.name]?.[String(v.index)];
    if (!want) {
      problems.push(`${where}: the record before held no fee or total for this view`);
      continue;
    }
    matched += 1;
    const got = rows.map((r) => [r.props.label, `${figure({ feeOrTotal: r.props.feeOrTotal, decimals: r.props.decimals }).exact} ${r.props.symbol}`]);
    if (json(got) !== json(want)) problems.push(`${where}: the fee rule is handed ${json(got)}; the record before held ${json(want)}`);
  }
  const kept = Object.values(fixture.views).reduce((n, byView) => n + Object.keys(byView).length, 0);
  if (matched !== kept) problems.push(`${kept} views of the record before show a fee or total; ${matched} views of the tree hand one to the fee rule`);
  return problems;
}

/** The review views of `reviews` on which the fee rule shortens a figure. */
async function shortenedViews(tree, reviews) {
  const figure = await tree.evaluator().component(FEE_FIGURE_REL, 'feeOrTotalFigure');
  return reviews.filter((v) => v.pieces.some((p) => p.type === 'FeeTotalRow' && figure({ feeOrTotal: p.props.feeOrTotal, decimals: p.props.decimals }).shortened));
}

const ruleLendFigures = async (tree) => figuresProblems(tree, 'lend', await lendReviews(tree));

/**
 * On every view of Lend whose fee is shortened, the amount that leaves is
 * drawn exactly, above the fold and above the fee: the amount Row
 * ("Supplying" / "Withdrawing"), whose value is the amount in full
 * (formatUnits with every decimal place of the asset) or the whole-position
 * sentence holding it. An approval sends nothing, so its step is not held here.
 */
async function ruleLendExactAmount(tree) {
  const problems = [];
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  const views = (await shortenedViews(tree, await lendReviews(tree))).filter((v) => v.key !== 'lend-approve');
  if (views.length === 0) return ['no view that sends has a shortened fee, so nothing is held (the table lost its long-fee scenario)'];
  const { symbol, decimals } = LEND.ASSET;
  for (const v of views) {
    const where = `"${v.name}" (${v.key})`;
    const amounts = LEND.LEND_WORLD_RULE.confusables(v.world).amount;
    const at = v.pieces.findIndex((p) => p.type === 'Row' && [I18N.t('lend.confirm.supplying'), I18N.t('lend.confirm.withdrawing')].includes(p.props.label));
    const fee = v.pieces.findIndex((p) => p.type === 'FeeTotalRow');
    const fold = v.pieces.findIndex((p) => p.type === 'ConfirmDetails');
    if (at < 0 || (fee >= 0 && at > fee) || (fold >= 0 && at > fold)) {
      problems.push(`${where}: the fee is shortened and the amount that leaves is not a Row above the fee and above "Details"`);
      continue;
    }
    const row = v.pieces[at].props;
    const candidates = row.label === I18N.t('lend.confirm.supplying') ? [amounts.typed] : [amounts.typedWithdraw, amounts.supplied];
    const exact = candidates.flatMap((u) => {
      const amount = formatUnits(u, decimals, decimals);
      return [`${amount} ${symbol}`, I18N.t('lend.confirm.all', { amount, symbol })];
    });
    if (!exact.includes(row.value)) problems.push(`${where}: the fee is shortened and the amount that leaves is drawn ${json(row.value)}, not exactly (${json(exact)})`);
  }
  return problems;
}

const ruleStakingFigures = async (tree) => figuresProblems(tree, 'staking', await stakingReviews(tree));

/**
 * On every view of Staking whose fee or total is shortened, the amount that
 * leaves is drawn exactly, above the fee and above "Details": by the outcome
 * card, whose first lines are the plan's summary lines
 * (stakingSummaryLines, drawn first by StakeOutcomeCard in StakingViews.tsx),
 * among them "You send" and the amount in full (formatUnits with all 18
 * decimal places) — the network's coin the transaction sends, or else the
 * token the plan sends. A view that sends nothing (a claim) has no amount to
 * hold; an approval sends nothing, so its step is not held here.
 */
async function ruleStakingExactAmount(tree) {
  const problems = [];
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  const summaryLines = await tree.evaluator().component('src/wallet/staking.ts', 'stakingSummaryLines');
  if (!tree.text('src/screens/StakingViews.tsx').includes('{stakingSummaryLines(plan).map((line) => (')) problems.push('StakeOutcomeCard does not draw the plan\'s summary lines');
  const views = (await shortenedViews(tree, await stakingReviews(tree))).filter((v) => v.key !== 'staking-approve');
  if (views.length === 0) return ['no view that sends has a shortened fee or total, so nothing is held'];
  for (const v of views) {
    const where = `"${v.name}" (${v.key})`;
    const at = v.pieces.findIndex((p) => p.type === 'StakeOutcomeCard');
    const fee = v.pieces.findIndex((p) => p.type === 'FeeTotalRow');
    const fold = v.pieces.findIndex((p) => p.type === 'ConfirmDetails');
    if (at < 0 || (fee >= 0 && at > fee) || (fold >= 0 && at > fold)) {
      problems.push(`${where}: a figure is shortened and the outcome card, which says what leaves, is not above the fee and above "Details"`);
      continue;
    }
    const { plan, nativeSymbol } = v.pieces[at].props;
    const sent = plan.main.value > 0n
      ? `You send ${formatUnits(plan.main.value, 18, 18)} ${nativeSymbol}`
      : plan.youSend ? `You send ${formatUnits(plan.youSend.amount, plan.youSend.decimals, plan.youSend.decimals)} ${plan.youSend.symbol}` : null;
    if (sent === null) continue;
    const drawn = summaryLines(plan);
    if (!drawn.includes(sent)) problems.push(`${where}: a figure is shortened and the outcome card does not say exactly ${json(sent)}: ${json(drawn)}`);
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Handle's review steps
// ---------------------------------------------------------------------------

const handleReviews = (tree) => reviewsOf(tree, SCREENS.handle);
const ruleHandleOrder = (tree) => ruleOrder(tree, SCREENS.handle);
const ruleHandleWarnings = (tree) => ruleWarnings(tree, SCREENS.handle);
const ruleHandleFold = (tree) => ruleFold(tree, SCREENS.handle);
const ruleHandleRecord = (tree) => ruleRecord(tree, SCREENS.handle);

/** The calldata of the table's stand-in calls, each named by what it does (handle-trace.mjs). */
const HANDLE_DATA = HANDLE.WORLD_CONSTANTS.DATA;
/** The calls that give the ENS registrar an allowance of USDC (a revoke sets it to zero and gives none). */
const HANDLE_ALLOWANCE_CALLS = new Set([HANDLE_DATA.approve, HANDLE_DATA.renewApprove]);
/** The account every scenario of the table makes active (handle-trace.mjs, its wallet's activeAccount). */
const HANDLE_ACCOUNT_NAME = 'Main account';

/**
 * The calldata of the calls a Handle review step sends, in order, as the
 * balance preview is handed them: a smart account's batch, or a regular
 * account's one transaction.
 */
function handleCallsOf(v) {
  const preview = v.pieces.find((p) => p.type === 'BalanceChangePreview')?.props;
  if (!preview) return [];
  return preview.batch ? preview.batch.map((c) => c.data) : [preview.request.data];
}

/** What a Handle review step does, by its calls: 'register', 'renew', 'renewApprove', 'prepare', or 'other' (a record or a revoke). */
function handleKindOf(v) {
  const calls = handleCallsOf(v);
  if (calls.includes(HANDLE_DATA.register)) return 'register';
  if (calls.includes(HANDLE_DATA.renew)) return 'renew';
  if (calls.length === 1 && calls[0] === HANDLE_DATA.renewApprove) return 'renewApprove';
  if ([HANDLE_DATA.createResolver, HANDLE_DATA.setAddress, HANDLE_DATA.approve, HANDLE_DATA.commit].some((d) => calls.includes(d))) return 'prepare';
  return 'other';
}

/**
 * The slots of Handle's own pieces: the call lines drawn above the fold (only
 * the approval lines are) and the line naming the approval a renewal follows
 * are lines a person checks (S); a sponsored smart-account fee, a Row that
 * says 0, is the fee (F); the secret note is with what warns or asks (W).
 */
function handleSlot(piece) {
  const type = String(piece.type);
  if (type === 'CallLines') return 1;
  if (type === 'Text' && textOf(piece).startsWith(I18N.t('staking.success.approvalTx', { hash: '\u0000' }).split('\u0000')[0])) return 1;
  if (type === 'Row' && piece.props.label === I18N.t('handle.row.feeSmart')) return 2;
  if (type === 'Note' && piece.props.text === I18N.t('handle.secretNote')) return 3;
  return undefined;
}

/** The secret note of the commitment: a warning, drawn above "Details" on every step that sends the commitment. */
function handleWarningLines(v) {
  const note = I18N.t('handle.secretNote');
  return { texts: new Set([note]), required: handleCallsOf(v).includes(HANDLE_DATA.commit) ? [note] : [] };
}

/** A regular account's renewal approval alone, refused for a failed simulation, has nothing to fold: its call line and the failure are above. */
function handleFoldMayBeEmpty(v) {
  const calls = handleCallsOf(v);
  return v.key === 'handle-tx-confirm' && calls.length === 1 && calls[0] === HANDLE_DATA.renewApprove && v.pieces.some((p) => p.type === 'WarningBox');
}

/**
 * One summary sentence; where the step pays or prepares (register, renew, the
 * renewal's approval, prepare) it names the paying account as the source
 * phrase does, and elsewhere (a record, a revoke) no account. Handle's
 * sentences name no network: the badge above them does.
 */
async function ruleHandleSummary(tree) {
  const problems = [];
  const { sourcePhrase } = await import(pathToFileURL(join(APP_ROOT, SOURCE_PHRASE_REL)).href);
  for (const v of await handleReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    const summaries = v.pieces.filter((p) => p.type === 'ConfirmSummary');
    if (summaries.length !== 1) {
      problems.push(`${where}: ${summaries.length} summary sentences, not one`);
      continue;
    }
    const text = summaries[0].props.text;
    const owner = v.pieces.find((p) => p.type === 'Row' && p.props.label === I18N.t('handle.row.owner'));
    if (!owner || !String(owner.props.value).startsWith(HANDLE_ACCOUNT_NAME)) problems.push(`${where}: the owner row does not name the table's account ${json(HANDLE_ACCOUNT_NAME)}`);
    const phrase = sourcePhrase({ kind: v.key === SCREENS.handle.aaKey ? 'smart' : 'regular', account: HANDLE_ACCOUNT_NAME });
    const pays = handleKindOf(v) !== 'other';
    if (pays && !text.includes(phrase)) problems.push(`${where}: the summary does not name the paying account as ${json(phrase)}: ${json(text)}`);
    if (!pays && text.includes(HANDLE_ACCOUNT_NAME)) problems.push(`${where}: a step that pays nothing names an account in its summary: ${json(text)}`);
  }
  return problems;
}

/**
 * On every view whose transaction or operation gives a contract an
 * allowance, the call line that names the spender and the exact amount is
 * above the fold: drawn by CallLines with only the approval lines, directly
 * under the summary (under the batch sentence when that is drawn), above the
 * fee and above "Details"; its text names the registrar in full and the exact
 * amount; it is not also folded; and no other call line is drawn above the
 * fold.
 */
async function ruleHandleApproval(tree) {
  const problems = [];
  const { callLineTexts } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/handle.ts')).href);
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  const { REGISTRAR, FEE, RENEW_FEE } = HANDLE.WORLD_CONSTANTS;
  const batchWords = approvalWords(SCREENS.handle);
  let held = 0;
  for (const v of await handleReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    const calls = handleCallsOf(v);
    const approvals = calls.map((d, i) => (HANDLE_ALLOWANCE_CALLS.has(d) ? i : -1)).filter((i) => i >= 0);
    const drawn = v.pieces.filter((p) => p.type === 'CallLines');
    if (approvals.length === 0) {
      if (drawn.length > 0) problems.push(`${where}: a step that gives no allowance draws call lines above the fold`);
      continue;
    }
    held += 1;
    if (drawn.length !== 1) {
      problems.push(`${where}: the step gives an allowance and ${drawn.length} call lines are drawn above the fold, not one`);
      continue;
    }
    const lines = drawn[0].props;
    if (json(lines.only) !== json(approvals)) problems.push(`${where}: the call lines above the fold are ${json(lines.only)}, not exactly the approval lines ${json(approvals)}`);
    const summary = v.pieces.findIndex((p) => p.type === 'ConfirmSummary');
    const under = v.pieces[summary + 1]?.type === 'Text' && textOf(v.pieces[summary + 1]).startsWith(batchWords) ? summary + 2 : summary + 1;
    const at = v.pieces.indexOf(drawn[0]);
    if (summary < 0 || at !== under) problems.push(`${where}: the approval line is not directly under the summary (or under the batch sentence)`);
    const fee = v.pieces.findIndex((p) => p.type === 'FeeTotalRow' || (p.type === 'Row' && p.props.label === I18N.t('handle.row.feeSmart')));
    if (fee >= 0 && at > fee) problems.push(`${where}: the approval line is drawn below the fee`);
    const fold = v.pieces.findIndex((p) => p.type === 'ConfirmDetails');
    if (fold >= 0 && at > fold) problems.push(`${where}: the approval line is drawn below "Details"`);
    const texts = callLineTexts(lines.lines);
    const folded = new Set((v.pieces[fold]?.props.items ?? []).map((i) => i.text));
    for (const i of approvals) {
      const amount = calls[i] === HANDLE_DATA.renewApprove ? RENEW_FEE : FEE;
      const exact = `exactly ${formatUnits(amount, 6, 6)} USDC (${amount} base units)`;
      if (!texts[i].includes(REGISTRAR) || !texts[i].includes(exact)) problems.push(`${where}: the approval line does not name the registrar ${REGISTRAR} and ${json(exact)}: ${json(texts[i])}`);
      if (folded.has(texts[i])) problems.push(`${where}: the approval line is also folded under "Details"`);
    }
  }
  if (held === 0) problems.push('no review step gives an allowance, so nothing is held (the table lost its approvals)');
  return problems;
}

/**
 * The approval call line as the real CallLines draws it: the component is
 * taken from this tree's src/screens/HandleViews.tsx by ui-pieces-eval.mjs
 * and drawn with the props each review view handed it, because the flow table
 * stands in for it and records only those props, while the component decides
 * which lines are visible. On every view that gives an allowance, it draws
 * exactly the lines at the approval indexes, in order: each with the text
 * callLineTexts gives it among all the step's lines (its number kept),
 * selectable, and spoken as spokenCallLine says with the props' resolver; each
 * drawn text names the registrar and the exact amount; and it draws nothing
 * else.
 */
async function ruleHandleApprovalDrawn(tree) {
  const problems = [];
  const { callLineTexts, spokenCallLine } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/handle.ts')).href);
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  const { REGISTRAR, FEE, RENEW_FEE } = HANDLE.WORLD_CONSTANTS;
  const CallLines = await (await tree.handleEvaluator()).component(HANDLE_VIEWS_REL, 'CallLines');
  let held = 0;
  for (const v of await handleReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    const calls = handleCallsOf(v);
    const approvals = calls.map((d, i) => (HANDLE_ALLOWANCE_CALLS.has(d) ? i : -1)).filter((i) => i >= 0);
    const pieces = v.pieces.filter((p) => p.type === 'CallLines');
    // A step without an allowance, or with other than one CallLines, is the placement rule's to report.
    if (approvals.length === 0 || pieces.length !== 1) continue;
    held += 1;
    const props = pieces[0].props;
    const all = callLineTexts(props.lines);
    const texts = [];
    const others = [];
    const walk = (n) => {
      if (typeof n === 'string') others.push(json(n));
      else if (n.el === 'Text') texts.push(n);
      else if (n.el === 'View') (n.children ?? []).forEach(walk);
      else others.push(n.el);
    };
    draw(CallLines({ ...props, theme: THEME })).forEach(walk);
    if (others.length > 0) problems.push(`${where}: CallLines draws ${others.join(', ')} besides its lines`);
    if (texts.length !== approvals.length) {
      problems.push(`${where}: CallLines draws ${texts.length} line(s), not exactly the ${approvals.length} approval line(s) at ${json(approvals)} of ${all.length}`);
      continue;
    }
    approvals.forEach((i, k) => {
      const node = texts[k];
      const children = node.children ?? [];
      const text = children.length === 1 && typeof children[0] === 'string' ? children[0] : null;
      if (text !== all[i]) problems.push(`${where}: CallLines draws ${json(text ?? children)} where line ${i + 1} of ${all.length} is ${json(all[i])}`);
      if (node.props?.selectable !== true) problems.push(`${where}: the drawn approval line is not selectable`);
      const spoken = spokenCallLine(all[i], props.resolver ?? null);
      if (node.props?.accessibilityLabel !== spoken) problems.push(`${where}: the drawn approval line is spoken ${json(node.props?.accessibilityLabel)}, not ${json(spoken)}`);
      const amount = calls[i] === HANDLE_DATA.renewApprove ? RENEW_FEE : FEE;
      const exact = `exactly ${formatUnits(amount, 6, 6)} USDC (${amount} base units)`;
      if (text === null || !text.includes(REGISTRAR) || !text.includes(exact)) problems.push(`${where}: the drawn approval line does not name the registrar ${REGISTRAR} and ${json(exact)}: ${json(text)}`);
    });
  }
  if (held === 0) problems.push('no review step gives an allowance, so nothing is drawn (the table lost its approvals)');
  return problems;
}

/**
 * Handle's notes as the real Note draws them (taken from this tree's
 * src/screens/HandleViews.tsx, as CallLines is above): on every review view,
 * each Note the screen hands a text draws exactly one Text holding that text
 * whole, spoken as the `spoken` prop says when the screen gives one and
 * otherwise with no label of its own, so the rules that judge a note by its
 * props (the secret note above "Details") judge what is drawn.
 */
async function ruleHandleNotesDrawn(tree) {
  const problems = [];
  const Note = await (await tree.handleEvaluator()).component(HANDLE_VIEWS_REL, 'Note');
  let held = 0;
  for (const v of await handleReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    for (const piece of v.pieces.filter((p) => p.type === 'Note')) {
      held += 1;
      const nodes = draw(Note({ ...piece.props, theme: THEME }));
      const node = nodes.length === 1 && typeof nodes[0] !== 'string' && nodes[0].el === 'Text' ? nodes[0] : null;
      const children = node?.children ?? [];
      const text = children.length === 1 && typeof children[0] === 'string' ? children[0] : null;
      if (node === null || text !== piece.props.text) problems.push(`${where}: Note handed ${json(piece.props.text)} draws ${json(nodes)}`);
      else if (node.props?.accessibilityLabel !== piece.props.spoken) problems.push(`${where}: Note handed the spoken text ${json(piece.props.spoken)} is spoken ${json(node.props?.accessibilityLabel)}`);
    }
  }
  if (held === 0) problems.push('no review step draws a Note, so nothing is drawn (the table lost its secret note)');
  return problems;
}

/**
 * A revoke sets the registrar's allowance back to zero and grants nothing:
 * its call line is folded, no call line is drawn above the fold, and its
 * summary says that the approval is removed and names the ENS registrar.
 */
async function ruleHandleRevoke(tree) {
  const problems = [];
  let held = 0;
  for (const v of await handleReviews(tree)) {
    if (!handleCallsOf(v).includes(HANDLE_DATA.revoke)) continue;
    held += 1;
    const where = `"${v.name}" (${v.key})`;
    const summary = v.pieces.find((p) => p.type === 'ConfirmSummary')?.props.text ?? '';
    if (!/\bremove\b/i.test(summary) || !summary.includes('approval') || !summary.includes('ENS registrar')) problems.push(`${where}: the summary does not say that the approval is removed and name the ENS registrar: ${json(summary)}`);
    if (v.pieces.some((p) => p.type === 'CallLines')) problems.push(`${where}: a call line is drawn above the fold on a step that grants nothing`);
    const items = v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? [];
    if (!items.some((i) => (i.text ?? '').includes('back to 0 USDC'))) problems.push(`${where}: the revoke's call line is not folded under "Details"`);
  }
  if (held === 0) problems.push('no revoke view, so nothing is held (the table lost its revoke scenarios)');
  return problems;
}

/** The batch sentence of a smart account's renewal (approval and renewal in one operation): directly under the summary, never folded, and nowhere else. */
async function ruleHandleBatch(tree) {
  const problems = [];
  for (const v of await handleReviews(tree)) {
    const calls = handleCallsOf(v);
    const batch = v.key === SCREENS.handle.aaKey && calls.includes(HANDLE_DATA.renew) && calls.length > 1;
    problems.push(...approvalLineProblems(v, SCREENS.handle, batch));
  }
  return problems;
}

/**
 * The fee, handed to the fee rule in the world's base units with 18
 * decimals: a regular account's as "Max network fee (paid in …)", a smart
 * account's as the bundler's estimate with the deposit note directly under
 * it; a sponsored operation's a Row that says 0.
 */
async function ruleHandleFee(tree) {
  const problems = [];
  for (const v of await handleReviews(tree)) {
    const where = `"${v.name}" (${v.key})`;
    const amounts = HANDLE.HANDLE_WORLD_RULE.confusables(v.world).amount;
    const fees = v.pieces.filter((p) => p.type === 'FeeTotalRow');
    const zero = v.pieces.filter((p) => p.type === 'Row' && p.props.label === I18N.t('handle.row.feeSmart'));
    if (v.key === SCREENS.handle.aaKey && v.world.sponsored) {
      if (fees.length !== 0 || zero.length !== 1 || zero[0].props.value !== '0') problems.push(`${where}: a sponsored operation does not show its fee as 0`);
      continue;
    }
    if (fees.length !== 1 || zero.length !== 0) {
      problems.push(`${where}: ${fees.length} fee rows handed to the fee rule and ${zero.length} rows that say 0, not one fee`);
      continue;
    }
    const fee = fees[0].props;
    const aa = v.key === SCREENS.handle.aaKey;
    const want = aa ? amounts.smartAccountFee : amounts.longFee ?? amounts.eoaFee;
    if (fee.feeOrTotal !== want || fee.decimals !== 18) problems.push(`${where}: the fee rule is handed ${String(fee.feeOrTotal)} with ${fee.decimals} decimals, not the world's fee ${String(want)} with 18`);
    const label = aa ? I18N.t('handle.row.feeSmart') : I18N.t('send.row.maxFeePaidIn', { symbol: fee.symbol });
    if (fee.label !== label) problems.push(`${where}: the fee is labelled ${json(fee.label)}, not ${json(label)}`);
    if (aa) {
      const deposit = v.pieces[v.pieces.indexOf(fees[0]) + 1];
      if (deposit?.type !== 'AaDepositNote' || deposit.props.symbol !== fee.symbol) problems.push(`${where}: the deposit note is not directly under the fee, with the fee's symbol ${json(fee.symbol)}`);
    }
  }
  return problems;
}

const ruleHandleFigures = async (tree) => figuresProblems(tree, 'handle', await handleReviews(tree));

/**
 * Handle's amount that leaves is said by the summary sentence, above the fee
 * and above "Details". On every register and renew view (and the renewal's
 * approval), the summary carries the amount with all six decimal places of
 * USDC (formatUnits with 6), and it is the amount the step's call line says
 * the registrar takes and, for register and renew, the amount the spending
 * check is handed (quoteOutflows): one figure, said three times. Every view
 * whose fee is shortened is one of these, or sends nothing.
 */
async function ruleHandleExactAmount(tree) {
  const problems = [];
  const { formatUnits } = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/balances.ts')).href);
  const reviews = await handleReviews(tree);
  let held = 0;
  for (const v of reviews) {
    const kind = handleKindOf(v);
    if (!['register', 'renew', 'renewApprove'].includes(kind)) continue;
    held += 1;
    const where = `"${v.name}" (${v.key})`;
    const summaryAt = v.pieces.findIndex((p) => p.type === 'ConfirmSummary');
    const fee = v.pieces.findIndex((p) => p.type === 'FeeTotalRow');
    const fold = v.pieces.findIndex((p) => p.type === 'ConfirmDetails');
    if (summaryAt < 0 || (fee >= 0 && summaryAt > fee) || (fold >= 0 && summaryAt > fold)) {
      problems.push(`${where}: the summary is not above the fee and above "Details"`);
      continue;
    }
    const summary = v.pieces[summaryAt].props.text;
    // The call line of the paying call: "which takes exactly X USDC" (register, renew) or "Approve exactly X USDC" (the approval), wherever it is drawn.
    const above = v.pieces.filter((p) => p.type === 'CallLines').flatMap((p) => p.props.lines);
    const folded = (v.pieces[fold]?.props.items ?? []).map((i) => i.text ?? '');
    const said = [...above, ...folded].flatMap((line) => [...line.matchAll(/(?:takes exactly|Approve exactly) (\d+\.\d{6}) USDC/g)].map((m) => m[1]));
    const outflow = v.pieces.find((p) => p.type === 'SpendingPolicyNotice')?.props.quoteOutflows?.[0]?.amount ?? null;
    const figures = new Set(said);
    if (outflow !== null) figures.add(formatUnits(outflow, 6, 6));
    if (kind !== 'renewApprove' && outflow === null) problems.push(`${where}: the spending check is handed no USDC for a step that pays`);
    if (figures.size !== 1) {
      problems.push(`${where}: the call line and the spending check give ${json([...figures])}, not one amount`);
      continue;
    }
    const [exact] = figures;
    if (!new RegExp(`(^|[^\\d.])${exact.replace('.', '\\.')} USDC($|[^\\d])`).test(summary)) problems.push(`${where}: the summary does not say ${exact} USDC exactly: ${json(summary)}`);
  }
  if (held === 0) problems.push('no register or renew view, so nothing is held');
  const shortened = await shortenedViews(tree, reviews);
  if (shortened.length === 0) problems.push('no view has a shortened fee (the table lost its long-fee scenario)');
  // A shortened view that is none of those sends nothing: no USDC handed to the spending check and no coin in any call
  // (an allowance it gives is said exactly by its approval line, which the approval rule holds above the fold).
  for (const v of shortened) {
    if (['register', 'renew', 'renewApprove'].includes(handleKindOf(v))) continue;
    const preview = v.pieces.find((p) => p.type === 'BalanceChangePreview')?.props;
    const values = preview ? (preview.batch ?? [preview.request]).map((c) => c.value ?? 0n) : [];
    const outflows = v.pieces.find((p) => p.type === 'SpendingPolicyNotice')?.props.quoteOutflows ?? [];
    if (outflows.length > 0 || values.some((x) => x !== 0n)) problems.push(`"${v.name}" (${v.key}): the fee is shortened on a step that sends an amount its summary does not say`);
  }
  return problems;
}

// ---------------------------------------------------------------------------
// The rules and the mutants
// ---------------------------------------------------------------------------

const RULE = {
  source: 'the phrase for the paying account is the reviewers\' table for every kind, named and unnamed, in English and Spanish, and a smart-account quote gives its kind',
  rowItem: 'a row folded under "Details" draws exactly what the Row of StakingViews draws, for 144 rows in English and Spanish',
  reRecord: 'the re-record mode refuses a step added, an argument, buttons or renders changed, a scenario gone or new, and accepts a change of drawing or headers alone',
  lendOrder: 'Lend: every review step is drawn in the order of the one layout (badge and title, summary and rows, fee, what warns or asks, "Details", buttons)',
  lendWarnings: 'Lend: nothing that warns or asks is folded, and a press refused for a failed simulation has its warning above "Details"',
  lendFold: 'Lend: every review step has one "Details", handed only its theme, look and items',
  lendSummary: 'Lend: every review step has one summary sentence naming the network of the badge, the exact amount and the paying account',
  lendApproval: 'Lend: a smart-account operation that also approves the Pool says so above "Details", directly under the summary, and nowhere else',
  lendFee: 'Lend: every review step shows one fee, handed to the fee rule in the world\'s base units with 18 decimals, and the amount that leaves is a Row of its own',
  lendRecord: 'Lend: every review step is drawn as the flow record holds it, and --re-record would accept the tree with no view changed',
  lendExactAmount: 'Lend: on every view whose fee is shortened, the amount that leaves is drawn exactly in its own Row, above the fee and above "Details"',
  lendFigures: 'Lend: every fee row is handed the exact figure the record held before the layout (the figure its press shows), view by view',
  stakingOrder: 'Staking: every review step is drawn in the order of the one layout, the plan\'s notes and the bundler note at the head of the warnings',
  stakingWarnings: 'Staking: nothing that warns or asks is folded, the plan\'s notes and the bundler note are drawn above "Details", and a press refused for a failed simulation has its warning above it',
  stakingFold: 'Staking: every review step has one "Details", handed only its theme, look and items',
  stakingSummary: 'Staking: every review step has one summary sentence naming the network of the badge, the exact amount and the paying account',
  stakingApproval: 'Staking: the token and spender rows of the approval stay above the fee, and a smart-account operation that also approves says so directly under the summary, nowhere else',
  stakingFee: 'Staking: the fee, and the worst-case total when the coin is sent, are handed to the fee rule in the world\'s base units with 18 decimals; a smart account\'s deposit note is directly under its fee',
  stakingExactAmount: 'Staking: on every view whose fee or total is shortened, the amount that leaves is drawn exactly by the outcome card ("You send …"), above the fee and above "Details"',
  stakingFigures: 'Staking: every fee and total row is handed the exact figure the record held before the layout (the figure its press shows), view by view',
  stakingRecord: 'Staking: every review step is drawn as the flow record holds it, and --re-record would accept the tree with no view changed',
  handleOrder: 'Handle: every review step is drawn in the order of the one layout, the approval call lines with the rows a person checks and the secret note at the head of the warnings',
  handleWarnings: 'Handle: nothing that warns or asks is folded, the secret note is drawn above "Details" on every step that sends the commitment, and a press refused for a failed simulation has its warning above it',
  handleFold: 'Handle: every review step has one "Details", handed only its theme, look and items, except a renewal\'s approval refused for a failed simulation, which has nothing to fold',
  handleSummary: 'Handle: every review step has one summary sentence, naming the paying account where the step pays or prepares and no account elsewhere',
  handleApproval: 'Handle: on every view whose transaction or operation gives a contract an allowance, the line that names the spender and the exact amount is above the fold, directly under the summary (or the batch sentence) and above the fee, and no other call line is',
  handleApprovalDrawn: 'Handle: the real CallLines, drawn with the props of every view that gives an allowance, draws exactly the approval lines, each numbered as among all the step\'s lines, selectable, spoken as spokenCallLine says and naming the registrar and the exact amount, and nothing else',
  handleNotesDrawn: 'Handle: the real Note, drawn with the props of every review view, draws one Text holding its text whole, spoken as its spoken prop says',
  handleRevoke: 'Handle: a revoke grants nothing: its summary says that the approval is removed and names the ENS registrar, its call line is folded, and no call line is drawn above the fold',
  handleBatch: 'Handle: the batch sentence of a smart account\'s renewal is directly under the summary, never folded, and nowhere else',
  handleFee: 'Handle: the fee is handed to the fee rule in the world\'s base units with 18 decimals, and a smart account\'s deposit note is directly under its fee',
  handleExactAmount: 'Handle: on every register and renew view the summary carries, with all six decimals, the amount the call line and the spending check are handed; a view whose fee is shortened sends nothing else',
  handleFigures: 'Handle: every fee row is handed the exact figure the record held before the layout (the figure its press shows), view by view',
  handleRecord: 'Handle: every review step is drawn as the flow record holds it, and --re-record would accept the tree with no view changed',
};
const RULES = [
  [RULE.source, ruleSource],
  [RULE.rowItem, ruleRowItem],
  [RULE.reRecord, ruleReRecord],
  [RULE.lendOrder, ruleLendOrder],
  [RULE.lendWarnings, ruleLendWarnings],
  [RULE.lendFold, ruleLendFold],
  [RULE.lendSummary, ruleLendSummary],
  [RULE.lendFee, ruleLendFee],
  [RULE.lendApproval, ruleLendApprovalLine],
  [RULE.lendRecord, ruleLendRecord],
  [RULE.lendExactAmount, ruleLendExactAmount],
  [RULE.lendFigures, ruleLendFigures],
  [RULE.stakingOrder, ruleStakingOrder],
  [RULE.stakingWarnings, ruleStakingWarnings],
  [RULE.stakingFold, ruleStakingFold],
  [RULE.stakingSummary, ruleStakingSummary],
  [RULE.stakingApproval, ruleStakingApproval],
  [RULE.stakingFee, ruleStakingFee],
  [RULE.stakingRecord, ruleStakingRecord],
  [RULE.stakingExactAmount, ruleStakingExactAmount],
  [RULE.stakingFigures, ruleStakingFigures],
  [RULE.handleOrder, ruleHandleOrder],
  [RULE.handleWarnings, ruleHandleWarnings],
  [RULE.handleFold, ruleHandleFold],
  [RULE.handleSummary, ruleHandleSummary],
  [RULE.handleApproval, ruleHandleApproval],
  [RULE.handleApprovalDrawn, ruleHandleApprovalDrawn],
  [RULE.handleNotesDrawn, ruleHandleNotesDrawn],
  [RULE.handleRevoke, ruleHandleRevoke],
  [RULE.handleBatch, ruleHandleBatch],
  [RULE.handleFee, ruleHandleFee],
  [RULE.handleRecord, ruleHandleRecord],
  [RULE.handleExactAmount, ruleHandleExactAmount],
  [RULE.handleFigures, ruleHandleFigures],
];

/** The folded "From account" row of Lend's regular steps, as the screen writes it. */
const FROM_ROW = "            rowDetailItem({ label: tx('From account'), value: activeAccount?.name ?? '—', sub: account.address, spoken: `${t('send.row.from')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}` }, localize),\n";
const FAILED_BOX = "        {eoaQuote.simulation.ok ? null : (\n          <WarningBox>{t('staking.simulation.failed', { reason: lendingSimulationText(eoaQuote.simulation.reason) })}</WarningBox>\n        )}\n";
const DETAILS_OPEN = '        <ConfirmDetails\n          theme={theme}\n          look={detailRowLooks.strong}\n          items={[\n';
const APPROVE_INTRO = "            { kind: 'line', text: t('lend.approve.intro'";
/** The approve step from its failed-simulation box to the start of its first folded line. */
const APPROVE_FAILED_BOX = `${FAILED_BOX}${DETAILS_OPEN}${FROM_ROW}${APPROVE_INTRO}`;
const FAILED_LINE = "            ...(eoaQuote.simulation.ok ? [] : [{ kind: 'line', text: t('staking.simulation.failed', { reason: lendingSimulationText(eoaQuote.simulation.reason) }) } as const]),\n";

/** Staking's smart-account approval line, as the screen draws it directly under the summary. */
const STAKING_BATCH = `        {batch && plan.approval ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {t('staking.aa.batch', { amount: exact18(plan.approval.amount), symbol: plan.approval.symbol, contract: localize(plan.contractLabel) })}
          </Text>
        ) : null}
`;
const STAKING_BATCH_ITEM = "            ...(batch && plan.approval ? [{ kind: 'line', text: t('staking.aa.batch', { amount: exact18(plan.approval.amount), symbol: plan.approval.symbol, contract: localize(plan.contractLabel) }) } as const] : []),\n";
const STAKING_AA_OUTCOME = '        <StakeOutcomeCard url={url} plan={plan} theme={theme} nativeSymbol={symbol} />\n';
const STAKING_CALLS = '            ...aaQuote.calls.map((c, i) =>\n';
const STAKING_KERNEL = `        {!aaQuote.deployed && aaQuote.accountType === 'kernel-v3.3' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('aa.kernelNote.alchemy')}</Text>
        ) : null}
`;
const STAKING_BUNDLER_LINE = "            { kind: 'line', text: tx('Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).') },\n";
const STAKING_PLAN_NOTES = '        {/* The plan\'s notes can name a risk of the action: they stay above "Details", at the head of the warnings. */}\n        {planNotes}\n';
const STAKING_FROM_ROW = "            rowDetailItem({ label: tx('From account'), value: activeAccount?.name ?? '—', sub: account.address, spoken: `${t('send.row.from')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}` }, localize),\n";
const STAKING_FAILED_BOX = "        {eoaQuote.simulation.ok ? null : (\n          <WarningBox>{t('staking.simulation.failed', { reason: eoaQuote.simulation.reason })}</WarningBox>\n        )}\n";
const STAKING_FAILED_LINE = "            ...(eoaQuote.simulation.ok ? [] : [{ kind: 'line', text: t('staking.simulation.failed', { reason: eoaQuote.simulation.reason }) } as const]),\n";
const STAKING_APPROVE_INTRO = "            { kind: 'line', text: t('staking.approve.intro'";
const STAKING_APPROVE_FEE = "        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}\n        <ImportedKeyNotice show={activeAccount?.imported === true} />\n        <RiskWarnings url={quotedUrl}";

/** Handle's pieces, as HandleScreen.tsx writes them. */
const HANDLE_TX_APPROVAL_LINES = '        {/* A call line that gives the registrar an allowance names the spender and the exact amount: it stays above "Details", directly under the summary. */}\n        {approvalLineIndexes(job).length > 0 ? <CallLines lines={job.lines} only={approvalLineIndexes(job)} theme={theme} resolver={jobResolver(job)} /> : null}\n';
const HANDLE_AA_APPROVAL_LINES = '        {/* A call line that gives the registrar an allowance names the spender and the exact amount: it stays above "Details", under the summary (and the batch sentence). */}\n        {approvalLineIndexes(job).length > 0 ? <CallLines lines={job.lines} only={approvalLineIndexes(job)} theme={theme} resolver={jobResolver(job)} /> : null}\n';
const HANDLE_TX_CALL_ITEMS = '\n      ...callItems(job, approvalLineIndexes(job)),\n';
const HANDLE_AA_CALL_ITEMS = '            ...callItems(job, approvalLineIndexes(job)),\n            // The register pre-flight';
const HANDLE_BATCH = "        {job.kind === 'renew' && job.renewal && job.calls.length > 1 ? (\n          <Text style={[styles.hint, { color: theme.textMuted }]}>{renewalBatchHeading(job.renewal.plan)}</Text>\n        ) : null}\n";
const HANDLE_DEPOSIT = '        <AaDepositNote fee={aaQuote.fee} deposit={aaQuote.deposit} sponsored={aaQuote.sponsored} symbol={symbol} />\n';
const HANDLE_IMPORTED = '        <ImportedKeyNotice show={activeAccount?.imported === true} />\n';
const HANDLE_TX_SECRET = "        {job.kind === 'prepare' && job.prepareIndex === 2 ? <Note text={t('handle.secretNote')} theme={theme} /> : null}\n";
const HANDLE_TX_FAILED_BOX = "        {eoaQuote.simulation.ok ? null : (\n          <WarningBox>{t('send.simulation.failed', { reason: eoaQuote.simulation.reason })}</WarningBox>\n        )}\n";
const HANDLE_TX_DETAILS_END = '        : []),\n    ];\n';
const HANDLE_TX_FOLD = '{txDetails.length > 0 ? <ConfirmDetails theme={theme} look={detailRowLooks.strong} items={txDetails} /> : null}';
const HANDLE_AA_FOLD = "        <ConfirmDetails\n          theme={theme}\n          look={detailRowLooks.strong}\n          items={[\n            ...(job.kind === 'prepare' ? [{ kind: 'line', text: t('handle.prepare.smartNote'";

/** CallLines' own code (src/screens/HandleViews.tsx): the lines it takes, and the filter that keeps the ones it is handed in `only`. */
const HANDLE_CALL_MAP = '{callLineTexts(lines).map((line, i) =>';
const HANDLE_CALL_FILTER = 'only === undefined || only.includes(i) ? (';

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
  { id: 'lend-step-changed', what: 'Lend\'s approve step goes back with a message (one step\'s argument changed)', rules: [RULE.lendRecord],
    edits: [[LEND_SCREEN_REL, "<Button title=\"Back\" variant=\"secondary\" onPress={() => backToForm('')} />\n          </>\n        )}\n      </Screen>\n    );\n  }\n\n  // ------------------------------------------------------- confirm (EOA)", "<Button title=\"Back\" variant=\"secondary\" onPress={() => backToForm('back')} />\n          </>\n        )}\n      </Screen>\n    );\n  }\n\n  // ------------------------------------------------------- confirm (EOA)"]] },
  { id: 'lend-warning-folded', what: 'the approval\'s failed simulation said under "Details" instead of above it', rules: [RULE.lendWarnings, RULE.lendRecord],
    edits: [[LEND_SCREEN_REL, APPROVE_FAILED_BOX, `${DETAILS_OPEN}${FROM_ROW}${FAILED_LINE}${APPROVE_INTRO}`]] },
  { id: 'lend-reserve-below-fold', what: 'the reserve card (paused or frozen) drawn after "Details"', rules: [RULE.lendOrder, RULE.lendWarnings],
    edits: [[LEND_SCREEN_REL, "        {/* The reserve card can say that the reserve is paused or frozen: it stays above \"Details\", at the head of the warnings. */}\n        {reserveCard}\n", ''],
      [LEND_SCREEN_REL, "        {phase === 'sending' ? (", "        {reserveCard}\n        {phase === 'sending' ? ("]] },
  { id: 'lend-fold-missing', what: 'the approve step\'s details drawn without the fold', rules: [RULE.lendFold],
    edits: [[LEND_SCREEN_REL, `${DETAILS_OPEN}${FROM_ROW}${APPROVE_INTRO}`, `${DETAILS_OPEN.replace('<ConfirmDetails', '<View')}${FROM_ROW}${APPROVE_INTRO}`]] },
  { id: 'lend-summary-other-source', what: 'the smart account\'s summary built for the regular account', rules: [RULE.lendSummary, RULE.lendRecord],
    edits: [[LEND_SCREEN_REL, 'source: smartAccountSource(aaQuote, accountName)', "source: { kind: 'regular', account: accountName }"]] },
  { id: 'lend-summary-shortened', what: 'the summary\'s amount shortened', rules: [RULE.lendSummary],
    edits: [[LEND_SUMMARY_REL, 'const amount = `${formatLending(plan.quote.amount, d)} ${d.asset.symbol}`;', 'const amount = `${formatLending(plan.quote.amount, d).slice(0, 4)} ${d.asset.symbol}`;']] },
  { id: 'lend-amount-fee-rule', what: 'the amount that leaves handed to the fee rule', rules: [RULE.lendFee],
    edits: [[LEND_SCREEN_REL, `    <Row
      label={plan.action.kind === 'supply' ? t('lend.confirm.supplying') : t('lend.confirm.withdrawing')}
      value={plan.quote.all ? t('lend.confirm.all', { amount: fmt(plan.quote.amount), symbol: asset.symbol }) : \`\${fmt(plan.quote.amount)} \${asset.symbol}\`}
      theme={theme}
    />`, `    <FeeTotalRow
      look={detailRowLooks.strong}
      label={plan.action.kind === 'supply' ? t('lend.confirm.supplying') : t('lend.confirm.withdrawing')}
      feeOrTotal={plan.quote.amount}
      decimals={asset.decimals}
      symbol={asset.symbol}
      theme={theme}
    />`]] },
  { id: 'lend-fee-rounded-down', what: 'the fee rounded down before the fee rule', rules: [RULE.lendFee],
    edits: [[LEND_SCREEN_REL, 'feeOrTotal={fee} decimals={18}', 'feeOrTotal={(fee / 10n ** 12n) * 10n ** 12n} decimals={18}']] },
  { id: 'lend-fee-after-warnings', what: 'the regular confirm\'s fee drawn after the warnings', rules: [RULE.lendOrder],
    edits: [[LEND_SCREEN_REL, "        {amountRow}\n        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}\n        {/* The reserve card", "        {amountRow}\n        {/* The reserve card"],
      [LEND_SCREEN_REL, "<RiskWarnings url={quotedUrl} wallet={account.address} to={eoaQuote.to} data={eoaQuote.data} transfersSubmittedByOthers={false} />\n        <SpendingPolicyNotice", "<RiskWarnings url={quotedUrl} wallet={account.address} to={eoaQuote.to} data={eoaQuote.data} transfersSubmittedByOthers={false} />\n        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}\n        <SpendingPolicyNotice"]] },
  { id: 'lend-approval-line-folded', what: 'the smart account\'s approval line folded under "Details"', rules: [RULE.lendApproval, RULE.lendRecord],
    edits: [[LEND_SCREEN_REL, `        {batch && plan.approval ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('lend.aa.batch', { amount: fmt(plan.approval.amount), symbol: plan.approval.symbol })}</Text>
        ) : null}
`, ''], [LEND_SCREEN_REL, "            ...callItems(lendingCallLines(plan)),\n", "            ...(batch && plan.approval ? [{ kind: 'line', text: t('lend.aa.batch', { amount: fmt(plan.approval.amount), symbol: plan.approval.symbol }) } as const] : []),\n            ...callItems(lendingCallLines(plan)),\n"]] },
  { id: 'lend-approval-line-below-amount', what: 'the smart account\'s approval line drawn under the amount row', rules: [RULE.lendApproval],
    edits: [[LEND_SCREEN_REL, `        {batch && plan.approval ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('lend.aa.batch', { amount: fmt(plan.approval.amount), symbol: plan.approval.symbol })}</Text>
        ) : null}
        {amountRow}`, `        {amountRow}
        {batch && plan.approval ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('lend.aa.batch', { amount: fmt(plan.approval.amount), symbol: plan.approval.symbol })}</Text>
        ) : null}`]] },
  { id: 'lend-detail-dropped', what: 'the worst-case line dropped from "Details"', rules: [RULE.lendRecord],
    edits: [[LEND_SCREEN_REL, "            { kind: 'line', text: t('staking.worstCase', { gwei: formatUnits(eoaQuote.maxFeePerGas, 9, 9), gas: eoaQuote.gasLimit.toString() }) },\n", '']] },
  { id: 'lend-amount-shortened', what: 'the amount that leaves shortened in Lend\'s amount row', rules: [RULE.lendExactAmount],
    edits: [[LEND_SCREEN_REL, ': `${fmt(plan.quote.amount)} ${asset.symbol}`}', ': `${fmt(plan.quote.amount).slice(0, 4)} ${asset.symbol}`}']] },
  { id: 'lend-fee-one-unit-more', what: 'the fee handed to the fee rule one base unit above the quote', rules: [RULE.lendFigures],
    edits: [[LEND_SCREEN_REL, 'feeOrTotal={fee} decimals={18}', 'feeOrTotal={fee + 1n} decimals={18}']] },
  { id: 'lend-sentence-reworded', what: 'a sentence of today reworded (the bundler\'s estimate)', rules: [RULE.lendRecord],
    edits: [[LEND_SCREEN_REL, "{ kind: 'line', text: tx('Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).') }", "{ kind: 'line', text: 'The bundler checked the operation.' }"]] },
  { id: 'staking-approval-line-folded', what: 'Staking\'s smart-account approval line folded under "Details"', rules: [RULE.stakingApproval, RULE.stakingRecord],
    edits: [[STAKING_SCREEN_REL, STAKING_BATCH, ''], [STAKING_SCREEN_REL, STAKING_CALLS, `${STAKING_BATCH_ITEM}${STAKING_CALLS}`]] },
  { id: 'staking-approval-line-below-outcome', what: 'Staking\'s smart-account approval line drawn under the outcome card', rules: [RULE.stakingApproval],
    edits: [[STAKING_SCREEN_REL, `${STAKING_BATCH}${STAKING_AA_OUTCOME}`, `${STAKING_AA_OUTCOME}${STAKING_BATCH}`]] },
  { id: 'staking-token-row-folded', what: 'the Token row of Staking\'s approval folded under "Details"', rules: [RULE.stakingApproval, RULE.stakingRecord],
    edits: [[STAKING_SCREEN_REL, '        <Row label="Token" value={plan.approval.token} mono theme={theme} />\n', ''],
      [STAKING_SCREEN_REL, STAKING_APPROVE_INTRO, `            rowDetailItem({ label: 'Token', value: plan.approval.token, mono: true }, localize),\n${STAKING_APPROVE_INTRO}`]] },
  { id: 'staking-kernel-note-folded', what: 'the bundler note of a smart account not deployed yet folded under "Details"', rules: [RULE.stakingWarnings, RULE.stakingRecord],
    edits: [[STAKING_SCREEN_REL, STAKING_KERNEL, ''],
      [STAKING_SCREEN_REL, STAKING_BUNDLER_LINE, `            ...(!aaQuote.deployed && aaQuote.accountType === 'kernel-v3.3' ? [{ kind: 'line', text: t('aa.kernelNote.alchemy') } as const] : []),\n${STAKING_BUNDLER_LINE}`]] },
  { id: 'staking-plan-notes-below-fold', what: 'the plan\'s notes of the regular confirm drawn after "Details"', rules: [RULE.stakingWarnings, RULE.stakingRecord],
    edits: [[STAKING_SCREEN_REL, STAKING_PLAN_NOTES, ''], [STAKING_SCREEN_REL, "        {phase === 'sending' ? (", "        {planNotes}\n        {phase === 'sending' ? ("]] },
  { id: 'staking-warning-folded', what: 'the approval\'s failed simulation said under "Details" instead of above it', rules: [RULE.stakingWarnings, RULE.stakingRecord],
    edits: [[STAKING_SCREEN_REL, `${STAKING_FAILED_BOX}${DETAILS_OPEN}${STAKING_FROM_ROW}${STAKING_APPROVE_INTRO}`, `${DETAILS_OPEN}${STAKING_FROM_ROW}${STAKING_FAILED_LINE}${STAKING_APPROVE_INTRO}`]] },
  { id: 'staking-fold-missing', what: 'Staking\'s approve step drawn without the fold', rules: [RULE.stakingFold],
    edits: [[STAKING_SCREEN_REL, `${DETAILS_OPEN}${STAKING_FROM_ROW}${STAKING_APPROVE_INTRO}`, `${DETAILS_OPEN.replace('<ConfirmDetails', '<View')}${STAKING_FROM_ROW}${STAKING_APPROVE_INTRO}`]] },
  { id: 'staking-summary-other-source', what: 'Staking\'s smart-account summary built for the regular account', rules: [RULE.stakingSummary, RULE.stakingRecord],
    edits: [[STAKING_SCREEN_REL, 'source: smartAccountSource(aaQuote, accountName)', "source: { kind: 'regular', account: accountName }"]] },
  { id: 'staking-summary-shortened', what: 'the approval\'s amount shortened in Staking\'s summary', rules: [RULE.stakingSummary],
    edits: [[STAKING_SUMMARY_REL, 'amount: formatUnits(approval.amount, 18, 18),', 'amount: formatUnits(approval.amount, 18, 18).slice(0, 4),']] },
  { id: 'staking-total-without-amount', what: 'the worst-case total handed to the fee rule without the amount sent', rules: [RULE.stakingFee],
    edits: [[STAKING_SCREEN_REL, "feeRow(tx('Total (worst case)'), eoaQuote.total)", "feeRow(tx('Total (worst case)'), eoaQuote.total - eoaQuote.amount)"]] },
  { id: 'staking-sent-shortened', what: 'the outcome card\'s "You send" amount shortened to six decimal places', rules: [RULE.stakingExactAmount],
    edits: [['src/wallet/staking.ts', "`${label} ${a.approximate ? '≈ ' : ''}${formatUnits(a.amount, a.decimals, a.decimals)} ${a.symbol}`", "`${label} ${a.approximate ? '≈ ' : ''}${formatUnits(a.amount, a.decimals, 6)} ${a.symbol}`"]] },
  { id: 'staking-total-one-unit-more', what: 'the worst-case total handed to the fee rule one base unit above the quote', rules: [RULE.stakingFigures],
    edits: [[STAKING_SCREEN_REL, "feeRow(tx('Total (worst case)'), eoaQuote.total)", "feeRow(tx('Total (worst case)'), eoaQuote.total + 1n)"]] },
  { id: 'staking-fee-after-warnings', what: 'the approval\'s fee drawn after the warnings', rules: [RULE.stakingOrder],
    edits: [[STAKING_SCREEN_REL, STAKING_APPROVE_FEE, "        <ImportedKeyNotice show={activeAccount?.imported === true} />\n        {feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}\n        <RiskWarnings url={quotedUrl}"]] },
  { id: 'handle-approval-line-folded', what: 'Handle\'s approval call line of a regular account folded under "Details"', rules: [RULE.handleApproval, RULE.handleRecord],
    edits: [[HANDLE_SCREEN_REL, HANDLE_TX_APPROVAL_LINES, ''], [HANDLE_SCREEN_REL, HANDLE_TX_CALL_ITEMS, '\n      ...callItems(job, []),\n']] },
  { id: 'handle-approval-line-below-fee', what: 'Handle\'s approval call line of a smart account drawn below the fee and its deposit note', rules: [RULE.handleApproval, RULE.handleOrder],
    edits: [[HANDLE_SCREEN_REL, HANDLE_AA_APPROVAL_LINES, ''], [HANDLE_SCREEN_REL, HANDLE_DEPOSIT, `${HANDLE_DEPOSIT}${HANDLE_AA_APPROVAL_LINES}`]] },
  { id: 'handle-revoke-summary-other', what: 'the revoke\'s summary built from another kind\'s sentence', rules: [RULE.handleRevoke, RULE.handleRecord],
    edits: [[HANDLE_SUMMARY_REL, "      return t('confirm.summary.handle.revoke');", "      return t('confirm.summary.handle.reverse', { name: job.name });"]] },
  { id: 'handle-batch-line-folded', what: 'the batch sentence of a smart account\'s renewal folded under "Details"', rules: [RULE.handleBatch, RULE.handleRecord],
    edits: [[HANDLE_SCREEN_REL, HANDLE_BATCH, ''], [HANDLE_SCREEN_REL, HANDLE_AA_CALL_ITEMS, `            ...(job.kind === 'renew' && job.renewal && job.calls.length > 1 ? [{ kind: 'line', text: renewalBatchHeading(job.renewal.plan) } as const] : []),\n${HANDLE_AA_CALL_ITEMS}`]] },
  { id: 'handle-batch-line-under-approval', what: 'the batch sentence drawn under the approval call line instead of under the summary', rules: [RULE.handleBatch, RULE.handleOrder],
    edits: [[HANDLE_SCREEN_REL, `${HANDLE_BATCH}${HANDLE_AA_APPROVAL_LINES}`, `${HANDLE_AA_APPROVAL_LINES}${HANDLE_BATCH}`]] },
  { id: 'handle-secret-note-folded', what: 'the secret note of the commitment folded under "Details"', rules: [RULE.handleWarnings, RULE.handleRecord],
    edits: [[HANDLE_SCREEN_REL, HANDLE_TX_SECRET, ''], [HANDLE_SCREEN_REL, HANDLE_TX_CALL_ITEMS, `${HANDLE_TX_CALL_ITEMS}      ...(job.kind === 'prepare' && job.prepareIndex === 2 ? [{ kind: 'line', text: t('handle.secretNote') } as const] : []),\n`]] },
  { id: 'handle-warning-folded', what: 'Handle\'s failed simulation said under "Details" instead of above it', rules: [RULE.handleWarnings, RULE.handleRecord],
    edits: [[HANDLE_SCREEN_REL, HANDLE_TX_FAILED_BOX, ''], [HANDLE_SCREEN_REL, HANDLE_TX_DETAILS_END, "        : [{ kind: 'line', text: t('send.simulation.failed', { reason: eoaQuote.simulation.reason }) } as const]),\n    ];\n"]] },
  { id: 'handle-empty-fold-drawn', what: 'an empty "Details" drawn for a renewal\'s approval refused for a failed simulation', rules: [RULE.handleFold, RULE.handleRecord],
    edits: [[HANDLE_SCREEN_REL, HANDLE_TX_FOLD, '<ConfirmDetails theme={theme} look={detailRowLooks.strong} items={txDetails} />']] },
  { id: 'handle-fold-missing', what: 'the smart account\'s details drawn without the fold', rules: [RULE.handleFold],
    edits: [[HANDLE_SCREEN_REL, HANDLE_AA_FOLD, HANDLE_AA_FOLD.replace('<ConfirmDetails', '<View')]] },
  { id: 'handle-summary-other-source', what: 'Handle\'s smart-account summary built for the regular account', rules: [RULE.handleSummary, RULE.handleRecord],
    edits: [[HANDLE_SCREEN_REL, 'handleSummary({ job, source: smartAccountSource(aaQuote, accountName) })', "handleSummary({ job, source: { kind: 'regular', account: accountName } })"]] },
  { id: 'handle-summary-register-shortened', what: 'the amount of the register summary shortened', rules: [RULE.handleExactAmount, RULE.handleRecord],
    edits: [[HANDLE_SUMMARY_REL, 'amount: formatUsdc(BigInt(job.record.total)), source: from', 'amount: formatUsdc(BigInt(job.record.total)).slice(0, 4), source: from']] },
  { id: 'handle-summary-renew-other-amount', what: 'the renewal summary saying one base unit less than the call', rules: [RULE.handleExactAmount, RULE.handleRecord],
    edits: [[HANDLE_SUMMARY_REL, 'days: HANDLE_DURATION_DAYS, amount: formatUsdc(job.renewal.plan.total)', 'days: HANDLE_DURATION_DAYS, amount: formatUsdc(job.renewal.plan.total - 1n)']] },
  { id: 'handle-fee-rounded-down', what: 'the regular account\'s fee rounded down before the fee rule', rules: [RULE.handleFee, RULE.handleFigures],
    edits: [[HANDLE_SCREEN_REL, "{feeRow(t('send.row.maxFeePaidIn', { symbol }), eoaQuote.fee)}", "{feeRow(t('send.row.maxFeePaidIn', { symbol }), (eoaQuote.fee / 10n ** 12n) * 10n ** 12n)}"]] },
  { id: 'handle-smart-fee-one-unit-more', what: 'the smart account\'s fee handed to the fee rule one base unit above the quote', rules: [RULE.handleFigures, RULE.handleFee],
    edits: [[HANDLE_SCREEN_REL, "feeRow(t('handle.row.feeSmart'), aaQuote.fee)", "feeRow(t('handle.row.feeSmart'), aaQuote.fee + 1n)"]] },
  { id: 'handle-deposit-note-away', what: 'the deposit note drawn under the imported-key notice instead of the fee', rules: [RULE.handleFee, RULE.handleOrder],
    edits: [[HANDLE_SCREEN_REL, `${HANDLE_DEPOSIT}${HANDLE_IMPORTED}`, `${HANDLE_IMPORTED}${HANDLE_DEPOSIT}`]] },
  { id: 'handle-call-lines-filter-inverted', what: 'CallLines drawing every call line except the approval', rules: [RULE.handleApprovalDrawn],
    edits: [[HANDLE_VIEWS_REL, HANDLE_CALL_FILTER, HANDLE_CALL_FILTER.replace('only.includes(i)', '!only.includes(i)')]] },
  { id: 'handle-call-lines-filter-dropped', what: 'CallLines drawing every call line whatever it is handed', rules: [RULE.handleApprovalDrawn],
    edits: [[HANDLE_VIEWS_REL, HANDLE_CALL_FILTER, HANDLE_CALL_FILTER.replace('only === undefined || only.includes(i)', 'only === undefined || only !== undefined')]] },
  { id: 'handle-call-lines-renumbered', what: 'CallLines numbering the lines it draws from 1 among themselves', rules: [RULE.handleApprovalDrawn],
    edits: [[HANDLE_VIEWS_REL, HANDLE_CALL_MAP, "{callLineTexts(only === undefined ? lines : lines.filter((_, k) => only.includes(k))).map((line, i) =>"],
      [HANDLE_VIEWS_REL, HANDLE_CALL_FILTER, HANDLE_CALL_FILTER.replace('only === undefined || only.includes(i)', 'only === undefined || i < only.length')]] },
  { id: 'handle-call-lines-not-spoken', what: 'CallLines drawing the lines without their spoken label', rules: [RULE.handleApprovalDrawn],
    edits: [[HANDLE_VIEWS_REL, ' accessibilityLabel={spokenCallLine(line, resolver)}', '']] },
  { id: 'handle-note-shortened', what: 'Note drawing only the first 40 characters of its text', rules: [RULE.handleNotesDrawn],
    edits: [[HANDLE_VIEWS_REL, '      {text}\n    </Text>', '      {text.slice(0, 40)}\n    </Text>']] },
];

/** The tree with mutant `m` planted, or { error }. */
function plant(m) {
  const overlay = {};
  for (const [rel, from, to] of m.edits) {
    const text = overlay[rel] ?? diskText(rel);
    const times = text.split(from).length - 1;
    if (times !== 1) return { error: `mutant could not be built: the anchor is found ${times} times in ${rel}: ${from.slice(0, 120)}` };
    if (from === to) return { error: `mutant could not be built: it changes nothing in ${rel}` };
    overlay[rel] = text.replace(from, to);
  }
  return { tree: treeOf(overlay) };
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
for (const a of argv) {
  if (a.startsWith('--') && !['--mutant', '--list-mutants'].includes(a)) {
    console.log(`check-confirm-layout: unknown flag ${a}`);
    process.exit(1);
  }
}
if (argv.includes('--list-mutants')) {
  for (const m of MUTANTS) console.log(`${m.id}: ${m.what}\n    must fail: ${m.rules.join(' | ')}`);
  process.exit(0);
}
const mutantAt = argv.indexOf('--mutant');
const MUTANT = mutantAt >= 0 ? MUTANTS.find((m) => m.id === argv[mutantAt + 1]) : null;
if (mutantAt >= 0 && !MUTANT) {
  console.log(`check-confirm-layout: no mutant ${argv[mutantAt + 1]} (see --list-mutants)`);
  process.exit(1);
}
let TREE = treeOf({});
if (MUTANT) {
  const planted = plant(MUTANT);
  console.log(`check-confirm-layout: RUN WITH THE MUTANT ${MUTANT.id} (${MUTANT.what}); it must fail: ${MUTANT.rules.join(' | ')}`);
  if (planted.error) check(`the mutant ${MUTANT.id} is planted`, false, planted.error);
  else TREE = planted.tree;
}

const runRule = async (rule, tree) => {
  try {
    return await rule(tree);
  } catch (e) {
    return [`the rule threw: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : e}`];
  }
};

console.log('check-confirm-layout: the rules');
for (const screen of Object.values(SCREENS)) {
  const reviews = await reviewsOf(TREE, screen);
  const byKey = Object.fromEntries([...screen.keys].map((k) => [k, reviews.filter((v) => v.key === k).length]));
  check(`${screen.name}'s table reaches every review step (${json(byKey)}), a shortened fee among them`,
    Object.values(byKey).every((n) => n > 0) && reviews.some((v) => v.pieces.some((p) => p.type === 'FeeTotalRow' && p.props.feeOrTotal > 999_999n)), json(byKey));
}
for (const [name, rule] of RULES) {
  const problems = await runRule(rule, TREE);
  check(name, problems.length === 0, problems.slice(0, 5).join('\n      '));
}

if (!MUTANT) {
  console.log('');
  console.log(`check-confirm-layout: the mutants (${MUTANTS.length}), each caught only when every rule it names fails on it`);
  const names = new Set(RULES.map(([n]) => n));
  const shown = new Set(MUTANTS.flatMap((m) => m.rules));
  const unshown = [...names].filter((n) => !shown.has(n));
  check('every rule is named by at least one mutant, and every mutant names rules that exist',
    unshown.length === 0 && MUTANTS.every((m) => m.rules.every((r) => names.has(r))), unshown.join(' | '));
  const ruleOf = new Map(RULES);
  for (const m of MUTANTS) {
    const planted = plant(m);
    if (planted.error) {
      check(`…mutant caught: ${m.what} (${m.id})`, false, planted.error);
      continue;
    }
    const held = [];
    for (const r of m.rules) if ((await runRule(ruleOf.get(r), planted.tree)).length === 0) held.push(r);
    check(`…mutant caught: ${m.what} (${m.id}), failing: ${m.rules.map((r) => `"${r.slice(0, 60)}…"`).join(', ')}`, held.length === 0,
      `these rules still hold on it: ${held.join(' | ')}`);
  }
}

console.log('');
console.log(`check-confirm-layout: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
