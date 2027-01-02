// A helper for the suites of the one confirm layout (not a suite): what every
// screen of the layout is held to, and the run that every suite of the layout
// shares.
//
// The layout's checks are split into several suites so that none of them
// comes near the runner's time limit: check-confirm-layout.mjs holds the
// shared parts (the phrase for the paying account, a row folded under
// "Details", the re-record mode of the flow suites), and each screen has a
// suite of its own (check-confirm-layout-lend.mjs, -staking.mjs and
// -handle.mjs), or more than one when its mutants take long (the Bridge's
// check-confirm-layout-bridge.mjs, -bridge-2.mjs, -bridge-3.mjs and
// -bridge-4.mjs). Almost all of a suite's time is spent running the screen's
// flow table, once for the tree on disk and once more for each mutant that
// changes one of the screen's own files, so a screen whose table is slow or
// whose mutants are many divides its mutants among several suites by how many
// such runs each makes.
//
// What is here:
//
//   - The tree a run reads (treeOf): the files on disk with a mutant's texts
//     in place, and what is read from it (the app's code taken by
//     ui-pieces-eval.mjs, flow-rerecord.mjs, this kit itself, and every
//     scenario of a screen's flow table run on the tree's screen files), each
//     made once per tree.
//     A screen's runs depend only on its own screen files (the table compiles
//     those and stands in for every other module), so a tree that changes
//     none of them shares the runs of the tree on disk instead of running
//     the table again; the rules read the runs and never change them.
//   - The review views of a screen and their pieces, the slots of the one
//     layout, and the rules every screen is held to: the order of the
//     layout, nothing that warns or asks folded, one "Details" handed only
//     its items, the summary sentence, the line that says a smart-account
//     operation also approves a contract, the flow record, and the exact
//     figures of the record before the layout.
//   - plant(mutant): the tree with a mutant's edits, each anchor found
//     exactly once.
//   - runLayoutSuite(definition, file): the run of one suite of a layout
//     definition (a screen's, or the shared parts'). See its comment.
//
// A definition is { label, screen (null for the shared parts), RULES
// ([text, rule] pairs), MUTANTS ({ id, what, rules, edits }), suites
// ([{ file, rules, mutants }]) }: `suites` names each suite file of the
// definition, whether it runs the rules on the tree on disk, and the ids of
// the mutants it plants. Every mutant is planted by exactly one suite, which
// the suite that runs the rules checks.
//
// A screen ({ id, name, table, worldRule, keys, aaKey, record, approvalKey })
// may also name the slot of a piece of its own (`slot(piece, at)`, a slot or
// undefined, given where the order stands: { seenSummary, seenDetails, last
// }), the sentences that stay at the head of its warnings (`warningLines`),
// the views on which nothing is left to fold (`foldMayBeEmpty`), and the
// network its summary names when that is not the badge's (`summaryNetwork`).

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_ROOT, createSourceQuery } from './source-query.mjs';
import { I18N, createEvaluator } from './ui-pieces-eval.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, `.mutants-confirm-layout-${process.pid}`);
process.on('exit', () => rmSync(DIR, { recursive: true, force: true }));
export const json = (v) => JSON.stringify(v);

let passed = 0;
let failed = 0;
export function check(name, ok, detail = '') {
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

export const FLOW_RERECORD_REL = 'scripts/flow-rerecord.mjs';
export const SOURCE_PHRASE_REL = 'src/wallet/source-phrase.ts';
/** This file, by its path inside the app, for the mutants that change it (check-confirm-layout.mjs plants them). */
export const KIT_REL = 'scripts/confirm-layout-kit.mjs';
/** The folder of the check scripts: this file's own, also when this file is read from a scratch copy elsewhere. */
const SCRIPTS_DIR = join(APP_ROOT, 'scripts');
/** The exact fee and total figures the records held before the layout, written by confirm-facts.mjs --write-figures. */
const FIGURES_FILE = join(APP_ROOT, 'scripts', 'fixtures', 'confirm-figures-before.json');
const FEE_FIGURE_REL = 'src/ui/fee-total-figure.ts';

export const diskText = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');
let scratch = 0;
const scratchDir = () => {
  const d = join(DIR, `t${(scratch += 1)}`);
  mkdirSync(d, { recursive: true });
  return d;
};

/** The runs of each screen's flow table on the screen files on disk, by screen id, shared by every tree that changes none of them. */
const DISK_RUNS = new Map();

/** Every scenario of a screen's flow table run with `screenOverlay` in place of its screen files: [{ name, world, trace, views }]. */
async function runTable(screen, screenOverlay) {
  const table = screen.table;
  const worldRule = screen.worldRule;
  const runs = [];
  for (const [name, scenario] of Object.entries(table.scenarios())) {
    const views = [];
    const trace = await table.runScenario(scenario, { overlay: Object.keys(screenOverlay).length > 0 ? screenOverlay : null, onView: (els) => views.push(els) });
    runs.push({ name, world: { ...worldRule.defaults, ...(scenario.world ?? {}) }, trace, views });
  }
  return runs;
}

/** A tree: the texts that differ from the disk, by path inside the app, and what is read from it, made once. */
export function treeOf(overlay) {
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
     * The same, for code that imports engine packages: each package named is
     * given as the real package (as confirm-facts.mjs gives it), everything
     * else is taken from this tree, a mutant's texts included.
     */
    packageEvaluator: (packageNames) => once(`ev-${packageNames.join(',')}`, async () => {
      const appRequire = createRequire(join(APP_ROOT, 'package.json'));
      const packages = Object.fromEntries(await Promise.all(packageNames.map(async (pkg) => [pkg, await import(pathToFileURL(appRequire.resolve(pkg)).href)])));
      return createEvaluator(createSourceQuery({ overlay }), scratchDir(), { packages });
    }),
    /** flow-rerecord.mjs of this tree, loaded from a scratch copy when a mutant changed it. */
    rerecord: () => once('rerecord', async () => {
      if (!(FLOW_RERECORD_REL in overlay)) return import('./flow-rerecord.mjs');
      const file = join(scratchDir(), 'flow-rerecord.mjs');
      writeFileSync(file, overlay[FLOW_RERECORD_REL]);
      return import(pathToFileURL(file).href);
    }),
    /**
     * This kit as the tree holds it, loaded from a scratch copy when a mutant
     * changed it; the copy's own imports are pointed at the files of the
     * scripts folder, so that it loads the same helpers, and a copy that makes
     * a copy of its own does the same.
     */
    kit: () => once('kit', async () => {
      if (!(KIT_REL in overlay)) return import('./confirm-layout-kit.mjs');
      const file = join(scratchDir(), 'confirm-layout-kit.mjs');
      writeFileSync(file, overlay[KIT_REL].replace(/(from |import\()'\.\/([^']+)'/g, (_, before, rel) => `${before}'${pathToFileURL(join(SCRIPTS_DIR, rel)).href}'`));
      return import(pathToFileURL(file).href);
    }),
    /** Every scenario of a screen's flow table run on this tree's screen files: [{ name, world, trace, views }]. */
    runsOf: (screen) => once(`runs-${screen.id}`, () => {
      const table = screen.table;
      const screenOverlay = Object.fromEntries(Object.entries(overlay).filter(([rel]) => rel === table.SCREEN_FILE || rel.startsWith(table.SCREEN_FOLDER)));
      if (Object.keys(screenOverlay).length > 0) return runTable(screen, screenOverlay);
      if (!DISK_RUNS.has(screen.id)) DISK_RUNS.set(screen.id, runTable(screen, {}));
      return DISK_RUNS.get(screen.id);
    }),
  };
}

// ---------------------------------------------------------------------------
// The review steps of a screen: what every screen of the layout is held to
// ---------------------------------------------------------------------------

const FRAGMENT = String(Symbol.for('flow-trace.fragment'));
const CONTAINERS = new Set(['Screen', 'View', 'T', FRAGMENT]);
export const WARNS = new Set(['LendReserveCard', 'ImportedKeyNotice', 'BalanceChangePreview', 'RiskWarnings', 'SpendingPolicyNotice', 'WarningBox', 'TrustStatementCard']);
export const SLOTS = ['the badge and title', 'the summary and the rows', 'the fee', 'what warns or asks', '"Details"', 'the buttons'];
export const SPONSORED_LABEL = 'Network fee';

export const textOf = (n) => {
  if (n === null || n === undefined || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join('');
  return textOf(n.props?.children);
};

/** The elements of a view a person meets in order: neither containers nor the inside of a Text. */
export function piecesOfView(els) {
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
export async function reviewsOf(tree, screen) {
  const out = [];
  for (const run of await tree.runsOf(screen)) {
    run.views.forEach((els, index) => {
      const key = els.find((e) => e.type === 'Screen')?.key ?? null;
      if (screen.keys.has(key)) out.push({ name: run.name, world: run.world, key, pieces: piecesOfView(els), index });
    });
  }
  return out;
}

/** The words a line starts with when it says that the smart-account operation also approves a contract. */
export const approvalWords = (screen) => I18N.t(screen.approvalKey, { amount: '\u0000', symbol: '\u0000', contract: '\u0000' }).split('\u0000')[0];

/**
 * The sentences of a review view that stay above "Details" at the head of the
 * warnings because they can name a risk, as the screen's definition names
 * them (`warningLines`); a screen without such sentences has none.
 */
function warningLines(screen, v) {
  return screen.warningLines ? screen.warningLines(v) : { texts: new Set(), required: [] };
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

export async function ruleOrder(tree, screen) {
  const problems = [];
  const words = approvalWords(screen);
  for (const v of await reviewsOf(tree, screen)) {
    let last = 0;
    let seenSummary = false;
    let seenDetails = false;
    const { texts } = warningLines(screen, v);
    for (const p of v.pieces) {
      const own = screen.slot?.(p, { seenSummary, seenDetails, last });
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

export async function ruleWarnings(tree, screen) {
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

export async function ruleFold(tree, screen) {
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

/**
 * One summary sentence naming the network of the badge (or, for a screen with
 * its own `summaryNetwork`, the network that names) and the paying account as
 * the folded account row names it; the problems, and the sentence.
 */
export async function summaryProblems(v, screen) {
  const { sourcePhrase } = await import(pathToFileURL(join(APP_ROOT, SOURCE_PHRASE_REL)).href);
  const summaries = v.pieces.filter((p) => p.type === 'ConfirmSummary');
  if (summaries.length !== 1) return { problems: [`"${v.name}" (${v.key}): ${summaries.length} summary sentences, not one`], text: null };
  const problems = [];
  const text = summaries[0].props.text;
  if (screen.summaryNetwork) {
    const network = screen.summaryNetwork(v);
    if (!network || !text.includes(network)) problems.push(`"${v.name}" (${v.key}): the summary does not name the sending network of the route (${network}): ${json(text)}`);
  } else {
    const badge = v.pieces.find((p) => p.type === 'NetworkBadge');
    if (!badge || !text.includes(badge.props.label)) problems.push(`"${v.name}" (${v.key}): the summary does not name the network of the badge (${badge?.props.label}): ${json(text)}`);
  }
  // The paying account, as the folded account row names it ("—" when it has no name).
  const accountRow = (v.pieces.find((p) => p.type === 'ConfirmDetails')?.props.items ?? []).find((i) => i.kind === 'row' && /^(From account|Owner account \(signs\))$/.test(i.label));
  const name = accountRow && accountRow.value !== '—' ? accountRow.value : null;
  const source = v.key === screen.aaKey ? { kind: 'smart', account: name } : { kind: 'regular', account: name };
  const phrase = sourcePhrase(source);
  if (!text.includes(phrase)) problems.push(`"${v.name}" (${v.key}): the summary does not name the paying account as ${json(phrase)}: ${json(text)}`);
  return { problems, text };
}

/** The line that says a smart-account operation also approves a contract: never folded, directly under the summary when the operation approves, nowhere else. */
export function approvalLineProblems(v, screen, approves) {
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

export async function ruleRecord(tree, screen) {
  const { reRecordDecision } = await import('./flow-rerecord.mjs');
  const record = JSON.parse(readFileSync(screen.record, 'utf8')).scenarios;
  const traces = Object.fromEntries((await tree.runsOf(screen)).map((r) => [r.name, r.trace]));
  const d = reRecordDecision(record, traces, 're-record');
  if (!d.ok) return [`--re-record would refuse this tree: ${d.problem}`];
  return d.changed.map((c) => `"${c.scenario}" view ${c.view} is not drawn as the record holds it: ${c.first.slice(0, 300)}`);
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
 * before that had such a Row is left without its FeeTotalRow. `figures` is
 * the record before by screen id (the fixture file unless a check hands it
 * made-up figures).
 */
export async function figuresProblems(tree, screenId, reviews, figures = JSON.parse(readFileSync(FIGURES_FILE, 'utf8'))) {
  const fixture = figures[screenId];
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
export async function shortenedViews(tree, reviews) {
  const figure = await tree.evaluator().component(FEE_FIGURE_REL, 'feeOrTotalFigure');
  return reviews.filter((v) => v.pieces.some((p) => p.type === 'FeeTotalRow' && figure({ feeOrTotal: p.props.feeOrTotal, decimals: p.props.decimals }).shortened));
}

// ---------------------------------------------------------------------------
// The mutants and the run
// ---------------------------------------------------------------------------

/** The tree with mutant `m` planted, or { error }. */
export function plant(m) {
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

const runRule = async (rule, tree) => {
  try {
    return await rule(tree);
  } catch (e) {
    return [`the rule threw: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : e}`];
  }
};

/**
 * Runs the suite `file` of a layout definition and exits with its result.
 *
 * The suite that runs the rules (its entry in `definition.suites` has
 * `rules: true`) checks that the screen's flow table reaches every review
 * step, a shortened fee among them, runs every rule on the tree on disk,
 * checks that every rule is named by at least one mutant of the definition
 * and every mutant names rules that exist, and checks that every mutant of
 * the definition is planted by exactly one of its suites, each a file beside
 * this one. Every suite then plants its own mutants, each caught only when
 * every rule it names fails on it.
 *
 *   --mutant <id>     run every rule of the definition on the tree with that
 *                     one mutant planted (the mutants' own section is left
 *                     out); the rules the mutant names must print FAIL lines
 *   --list-mutants    print each mutant's id, the suite that plants it and
 *                     the rules it must break
 */
export async function runLayoutSuite(definition, file) {
  const name = file.replace(/\.mjs$/, '');
  const { screen, RULES, MUTANTS, suites } = definition;
  const part = suites.find((s) => s.file === file);
  const suiteOf = (id) => suites.find((s) => s.mutants.includes(id))?.file ?? '(no suite)';
  const argv = process.argv.slice(2);
  for (const a of argv) {
    if (a.startsWith('--') && !['--mutant', '--list-mutants'].includes(a)) {
      console.log(`${name}: unknown flag ${a}`);
      process.exit(1);
    }
  }
  if (argv.includes('--list-mutants')) {
    for (const m of MUTANTS) console.log(`${m.id}: ${m.what}\n    planted by: ${suiteOf(m.id)}\n    must fail: ${m.rules.join(' | ')}`);
    process.exit(0);
  }
  const mutantAt = argv.indexOf('--mutant');
  const MUTANT = mutantAt >= 0 ? MUTANTS.find((m) => m.id === argv[mutantAt + 1]) : null;
  if (mutantAt >= 0 && !MUTANT) {
    console.log(`${name}: no mutant ${argv[mutantAt + 1]} of ${definition.label} (see --list-mutants)`);
    process.exit(1);
  }
  if (!part) {
    check(`${file} is one of the suites of ${definition.label}`, false, `its suites are ${suites.map((s) => s.file).join(', ')}`);
    console.log(`${name}: ${passed} passed, ${failed} failed`);
    process.exit(1);
  }
  let TREE = treeOf({});
  if (MUTANT) {
    const planted = plant(MUTANT);
    console.log(`${name}: RUN WITH THE MUTANT ${MUTANT.id} (${MUTANT.what}); it must fail: ${MUTANT.rules.join(' | ')}`);
    if (planted.error) check(`the mutant ${MUTANT.id} is planted`, false, planted.error);
    else TREE = planted.tree;
  }

  if (part.rules || MUTANT) {
    console.log(`${name}: the rules`);
    if (screen) {
      const reviews = await reviewsOf(TREE, screen);
      const byKey = Object.fromEntries([...screen.keys].map((k) => [k, reviews.filter((v) => v.key === k).length]));
      check(`${screen.name}'s table reaches every review step (${json(byKey)}), a shortened fee among them`,
        Object.values(byKey).every((n) => n > 0) && reviews.some((v) => v.pieces.some((p) => p.type === 'FeeTotalRow' && p.props.feeOrTotal > 999_999n)), json(byKey));
    }
    for (const [text, rule] of RULES) {
      const problems = await runRule(rule, TREE);
      check(text, problems.length === 0, problems.slice(0, 5).join('\n      '));
    }
  }

  if (!MUTANT) {
    const names = new Set(RULES.map(([n]) => n));
    if (part.rules) {
      console.log('');
      console.log(`${name}: the mutants of ${definition.label} (${MUTANTS.length}) and the suites that plant them`);
      const shown = new Set(MUTANTS.flatMap((m) => m.rules));
      const unshown = [...names].filter((n) => !shown.has(n));
      check('every rule is named by at least one mutant, and every mutant names rules that exist',
        unshown.length === 0 && MUTANTS.every((m) => m.rules.every((r) => names.has(r))), unshown.join(' | '));
      const planted = MUTANTS.map((m) => [m.id, suites.filter((s) => s.mutants.includes(m.id)).length]);
      const ids = new Set(MUTANTS.map((m) => m.id));
      const strays = suites.flatMap((s) => s.mutants).filter((id) => !ids.has(id));
      const missing = suites.filter((s) => !existsSync(join(HERE, s.file))).map((s) => s.file);
      check(`every mutant of ${definition.label} is planted by exactly one of its suites (${suites.map((s) => s.file).join(', ')}), each a file beside this one`,
        planted.every(([, n]) => n === 1) && strays.length === 0 && missing.length === 0,
        json({ notOnce: planted.filter(([, n]) => n !== 1), strays, missing }));
    }
    const mine = MUTANTS.filter((m) => part.mutants.includes(m.id));
    console.log('');
    console.log(`${name}: the mutants this suite plants (${mine.length}), each caught only when every rule it names fails on it`);
    const ruleOf = new Map(RULES);
    for (const m of mine) {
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
  console.log(`${name}: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
