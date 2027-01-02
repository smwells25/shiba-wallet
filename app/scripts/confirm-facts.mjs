// A helper for reviewing a change of layout (not a suite): what a screen's
// review steps tell a person, before and after the change, as facts that do
// not depend on where on the screen they are drawn.
//
//   node scripts/confirm-facts.mjs <screen> --base <commit> [--language es] [--open-fold]
//   node scripts/confirm-facts.mjs <screen> --base <commit> --write-figures
//
// --language es runs both sides with the app's language set to Spanish (the
// flow records are taken in English, so the proofs against the records are
// left out and said to be; the steps, the facts and the other views are
// compared as in English). A <T> element is drawn by the tables' stand-in as
// its English text in either language; the facts read a <T> through the
// app's localize, as src/i18n/T.tsx shows it.
//
// --open-fold also prints, for each distinct "Details" of each review step,
// its items as ConfirmDetails draws them when the fold is open: each item is
// drawn by the real detailItem of src/ui/ConfirmDetails.tsx (taken from the
// tree by ui-pieces-eval.mjs), and written as a person meets it, with what a
// screen reader is told.
//
// --write-figures, in English only and only when every proof and comparison
// below holds, writes the screen's part of fixtures/confirm-figures-before.json:
// for every review view of every scenario that draws a FeeTotalRow, the label
// and the value of the Row of the base that each FeeTotalRow stands for (the
// base's Row with the same label in the same view), as the base drew it. That
// is the exact figure the record of the screen held before the layout; the
// screen's suite of the layout (check-confirm-layout-<screen>.mjs, through
// figuresProblems in confirm-layout-kit.mjs) holds every FeeTotalRow of the
// tree to it. The other parts of the file are left as they are.
//
// <screen> is one of the screens in SCREENS below. The helper runs every
// scenario of the screen's flow table twice, live: once with the screen's own
// files as they are in <commit> (read with `git show`, laid over the tree's),
// and once with the tree as it is. Before it compares anything it proves that
// each run is the run its record describes: the base run of every scenario the
// record at <commit> holds gives that record's trace exactly, and the tree run
// of every scenario gives the tree's record exactly. A scenario the record at
// <commit> does not hold (one added since) is named, with no record to prove
// it against.
//
// It then reports, and exits 1 when any of these does not hold:
//
//   (a) The steps. Scenario by scenario, the trace without its 'drawn' events
//       and without the headers of each 'view' is the same in both runs.
//   (b) The facts of each review step (a view whose Screen key is one of the
//       screen's review keys, or, for a screen that names `reviewView`, a view
//       it picks on either side: the Bridge's views that draw the fee of a
//       delivery or mint panel). Every element is written as a fact:
//         - a Text: its text, its accessibility props and `selectable`;
//           a <T> inside it is part of its text, not a fact of its own;
//         - a Row: its label, value and sub line as it shows them (through
//           localize, as the Row of StakingViews does), `mono` and its
//           spoken sentence;
//         - a FeeTotalRow: a row fact whose value is the fee's exact text,
//           `${formatUnits(fee, decimals, decimals)} ${symbol}` (the text the
//           old Row was given), so a fee that moved from a Row to a
//           FeeTotalRow is the same fact; the fees the FeeTotalRow shortens
//           are listed apart, with the figure it shows;
//         - an element of the screen's own components that SCREENS names
//           under `drawn` (Handle: CallLines and Note of
//           src/screens/HandleViews.tsx): drawn by that component itself,
//           taken by ui-pieces-eval.mjs from the side's own tree (the base's
//           file for the base's views, the tree's for the tree's), with the
//           props the screen handed it; each Text it draws is a text fact,
//           as a Text of the screen is;
//         - each item of a ConfirmDetails: a row item as a row fact, a line
//           item as a text fact, a heading item as a text fact with the
//           header role; each is marked as folded;
//         - every other element by its type and props (looks, styles and
//           children left out), with its text for a WarningBox.
//       Containers (Screen, View, a fragment) and keys are not facts. Empty, null and
//       false fields are left out of a fact. The facts of the base and the
//       tree are compared as lists without order: a fact of the base that the
//       tree has only folded is listed as folded; a sentence or row of the
//       base the tree still draws outside the fold is listed as kept above
//       the fold; a ConfirmSummary is an
//       allowed addition; any other fact gone or added is NOT ALLOWED.
//   (c) Every other view (a form, a result, a step in progress outside the
//       review keys) is drawn exactly as on the base.
//   (d) A ConfirmDetails is handed its theme, its look and its items and
//       nothing else (no children), and every FeeTotalRow is handed a bigint
//       and whole decimals.
//
// What the facts cannot show: colours and sizes (left out with the looks,
// so a sentence whose colour changed is listed nowhere; the report of the
// change names each), whether the fold is drawn closed (the layout's suite
// checks it), and whether a row folded under "Details" is drawn as the Row
// drew it (the layout's suite holds rowDetailItem to the real Row).

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_ROOT } from './source-query.mjs';
import { stepsOf, firstEventDifference } from './flow-rerecord.mjs';

const json = (v) => JSON.stringify(v);
const appModule = (rel) => import(pathToFileURL(join(APP_ROOT, rel)).href);

/** The screens this helper knows: the flow table, its record, and the Screen keys of the review steps. */
export const SCREENS = Object.freeze({
  lend: { table: './lend-trace.mjs', fixture: 'scripts/fixtures/lend-trace-before.json', reviewKeys: ['lend-approve', 'lend-confirm', 'lend-aa-confirm'] },
  staking: { table: './staking-trace.mjs', fixture: 'scripts/fixtures/staking-trace-before.json', reviewKeys: ['staking-approve', 'staking-confirm', 'staking-aa-confirm'] },
  handle: {
    table: './handle-trace.mjs', fixture: 'scripts/fixtures/handle-trace-before.json', reviewKeys: ['handle-tx-confirm', 'handle-aa-confirm'],
    // The flow table draws these as stand-ins; the facts take what the real components draw.
    drawn: { file: 'src/screens/HandleViews.tsx', components: ['CallLines', 'Note'], packages: ['@shiba-wallet/chains-evm'] },
  },
  bridge: {
    table: './bridge-trace.mjs', fixture: 'scripts/fixtures/bridge-trace-before.json', reviewKeys: ['bridge-approve', 'bridge-confirm', 'bridge-aa-confirm'],
    // The delivery and mint panels confirm a transaction inside the transfer cards of another view (the form, or the
    // result): such a view is compared by its facts too, on both sides, when it draws a panel's fee.
    reviewView: (els, t) => {
      const labels = ['bridge.row.maxFeeDelivery', 'bridge.row.maxFeeMint'].map((k) => new RegExp(`^${t(k, { symbol: '\u0000' }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('\u0000', '.+')}$`));
      return els.some((e) => (e.type === 'Row' || e.type === 'FeeTotalRow') && labels.some((re) => re.test(String(e.props?.label))));
    },
  },
});

/** The figures of the base that the FeeTotalRows of the tree stand for (see --write-figures). */
export const FIGURES_FILE = 'scripts/fixtures/confirm-figures-before.json';

/** Elements that only hold others: the screen, a view, a fragment, and a <T> (part of its Text's text). */
const CONTAINERS = new Set(['Screen', 'View', 'T', String(Symbol.for('flow-trace.fragment'))]);
const LOOK_PROPS = new Set(['style', 'theme', 'look', 'placeholderTextColor', 'children']);
const TEXT_FACT_PROPS = ['accessibilityRole', 'accessibilityLabel', 'accessibilityHint', 'accessibilityLiveRegion', 'accessible', 'importantForAccessibility', 'accessibilityElementsHidden', 'selectable'];

/** A value as plain data: a bigint as "<n>n", a function as "ƒ", a tagged stand-in as "#<tag>". */
function plain(v, depth = 0) {
  if (v === undefined) return undefined;
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'bigint') return `${v}n`;
  if (typeof v === 'function') return 'ƒ';
  if (depth > 5) return '…';
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1));
  if (typeof v === 'object') {
    if (typeof v.__tag === 'string') return `#${v.__tag}`;
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, plain(v[k], depth + 1)]));
  }
  return String(v);
}

/** A fact without its empty, null, undefined and false fields, its keys in order. */
function tidy(fact) {
  const empty = (v) => v === undefined || v === null || v === false || v === '' || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0);
  return Object.fromEntries(Object.keys(fact).sort().filter((k) => !empty(fact[k])).map((k) => [k, fact[k]]));
}

/**
 * The text an element shows: its string children, joined, with a <T>'s text
 * through `localize`, as src/i18n/T.tsx shows it (the tables' stand-in for <T>
 * keeps the English).
 */
function textOf(n, localize = (x) => x) {
  if (n === null || n === undefined || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map((c) => textOf(c, localize)).join('');
  if (n.type === 'T' && typeof n.props?.children === 'string') return localize(n.props.children);
  return textOf(n.props?.children, localize);
}

/** Whether `el` lies inside a Text of the view (its text is then part of that Text's). */
function insideText(els) {
  const inner = new Set();
  const mark = (n) => {
    if (n === null || n === undefined || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(mark);
    inner.add(n);
    mark(n.props?.children);
  };
  for (const e of els) if (e.type === 'Text') mark(e.props?.children);
  return inner;
}

/**
 * The facts of one rendered view (its elements, depth first), with the
 * problems of rule (d) and the fees a FeeTotalRow shortens. `units` gives
 * formatUnits, feeOrTotalFigure and the app's localize.
 */
export function factsOfView(els, units) {
  const facts = [];
  const problems = [];
  const shortened = [];
  const inner = insideText(els);
  const rowFact = (r, folded) => tidy({ kind: 'row', label: r.label, value: r.value, sub: r.sub, mono: r.mono, spoken: r.spoken, folded });
  for (const e of els) {
    const type = String(e.type);
    if (CONTAINERS.has(type) || inner.has(e)) continue;
    const p = e.props ?? {};
    if (type === 'Text') {
      facts.push(tidy({ kind: 'text', text: textOf(e, units.localize), ...Object.fromEntries(TEXT_FACT_PROPS.map((k) => [k, plain(p[k])])) }));
    } else if (type === 'Row') {
      // The Row of StakingViews shows its label, value and sub line through localize(); the trace holds what it is handed.
      const localize = units.localize ?? ((x) => x);
      facts.push(rowFact({ label: localize(p.label), value: localize(p.value), sub: p.sub ? localize(p.sub) : p.sub, mono: p.mono, spoken: p.spoken }, false));
    } else if (type === 'FeeTotalRow') {
      if (typeof p.feeOrTotal !== 'bigint' || !Number.isInteger(p.decimals) || p.decimals < 0) {
        problems.push(`a FeeTotalRow "${p.label}" is handed ${json(plain(p.feeOrTotal))} with decimals ${json(p.decimals)}`);
        continue;
      }
      const exact = units.formatUnits(p.feeOrTotal, p.decimals, p.decimals);
      const figure = units.feeOrTotalFigure({ feeOrTotal: p.feeOrTotal, decimals: p.decimals });
      if (figure.exact !== exact) problems.push(`a FeeTotalRow "${p.label}": its exact figure ${figure.exact} is not formatUnits' ${exact}`);
      if (figure.shortened) shortened.push({ label: p.label, units: `${p.feeOrTotal}n`, decimals: p.decimals, shown: `${figure.shown} ${p.symbol}`, exact: `${exact} ${p.symbol}` });
      facts.push(rowFact({ label: p.label, value: `${exact} ${p.symbol}`, sub: p.sub, mono: false, spoken: p.rowSpoken?.accessibilityLabel }, false));
    } else if (units.drawn?.components[type]) {
      // Drawn by the component itself (see (b) above): each Text it draws is a text fact; a View only holds them.
      const walk = (n) => {
        if (typeof n === 'string') return;
        if (n.el === 'Text') {
          const text = (n.children ?? []).filter((c) => typeof c === 'string').join('');
          facts.push(tidy({ kind: 'text', text, ...Object.fromEntries(TEXT_FACT_PROPS.map((k) => [k, plain(n.props?.[k])])) }));
        } else if (n.el !== 'View') problems.push(`${type} draws a ${n.el}, which the facts do not write`);
        if (n.el !== 'Text') (n.children ?? []).forEach(walk);
      };
      units.drawn.draw(units.drawn.components[type]({ ...p, theme: units.drawn.THEME })).forEach(walk);
    } else if (type === 'ConfirmDetails') {
      const extra = Object.keys(p).filter((k) => !['theme', 'look', 'items'].includes(k));
      if (extra.length > 0) problems.push(`a ConfirmDetails is handed ${extra.join(', ')} besides its theme, look and items`);
      for (const item of p.items ?? []) {
        if (item.kind === 'row') facts.push(rowFact({ label: item.label, value: item.value, sub: item.sub, mono: item.mono, spoken: item.rowSpoken?.accessibilityLabel }, true));
        else if (item.kind === 'line') facts.push(tidy({ kind: 'text', text: item.text, ...plain(item.spoken ?? {}), selectable: item.selectable, folded: true }));
        else if (item.kind === 'heading') facts.push(tidy({ kind: 'text', text: item.text, ...plain(item.spoken ?? {}), accessibilityRole: 'header', folded: true }));
        else problems.push(`a ConfirmDetails item of an unknown kind: ${json(plain(item))}`);
      }
    } else {
      const props = Object.fromEntries(Object.keys(p).filter((k) => !LOOK_PROPS.has(k)).map((k) => [k, plain(p[k])]));
      facts.push(tidy({ kind: type, ...props, ...(type === 'WarningBox' ? { text: textOf(e, units.localize) } : {}) }));
    }
  }
  return { facts, problems, shortened };
}

/** The base's and the tree's facts of one view compared: { gone, added, folded, kept, allowedAdded }; `kept` holds the sentences and rows still outside the fold. */
export function compareFacts(base, tree) {
  const key = (f) => {
    const { folded, ...rest } = f;
    void folded;
    return json(rest);
  };
  const left = base.map(key);
  const out = { gone: [], added: [], folded: [], kept: [], allowedAdded: [] };
  const remaining = [...left];
  for (const f of tree) {
    const k = key(f);
    const i = remaining.indexOf(k);
    if (i >= 0) {
      remaining.splice(i, 1);
      if (f.folded) out.folded.push(k);
      else if (f.kind === 'text' || f.kind === 'row') out.kept.push(k);
    } else if (f.kind === 'ConfirmSummary') out.allowedAdded.push(k);
    else out.added.push(k);
  }
  out.gone = remaining;
  return out;
}

/**
 * Prints each distinct "Details" open, item by item, as ConfirmDetails draws
 * it: the item drawn by the tree's detailItem down to React Native's
 * stand-ins, then written as its texts in order, with what a screen reader is
 * told where that differs from the text, and the items' colour.
 */
async function printOpenFolds(folds, language) {
  const { createEvaluator, draw, THEME, removeScratch } = await import('./ui-pieces-eval.mjs');
  const { createSourceQuery } = await import('./source-query.mjs');
  const dir = join(APP_ROOT, 'scripts', `.mutants-confirm-facts-${process.pid}`);
  const ev = createEvaluator(createSourceQuery({}), dir);
  try {
    const detailItem = await ev.component('src/ui/ConfirmDetails.tsx', 'detailItem');
    const looks = await ev.component('src/ui/detail-row-looks.ts', 'detailRowLooks');
    console.log(`\n  "Details" open, as drawn (${language}), one of each distinct fold:`);
    for (const { key, items, first } of folds) {
      console.log(`\n    ${key}  [first in "${first}"]`);
      items.forEach((item, i) => {
        const nodes = draw(detailItem(item, i, THEME, looks.strong));
        console.log(`      ${String(i + 1).padStart(2)}. ${describeDrawn(nodes)}`);
      });
    }
  } finally {
    removeScratch(dir);
  }
}

/** A drawn item as one line: the kind of its top element's role, its texts, and what is spoken. */
function describeDrawn(nodes) {
  const texts = [];
  const spoken = [];
  let head = null;
  const walk = (n, hidden) => {
    if (typeof n === 'string') return;
    const p = n.props ?? {};
    const isHidden = hidden || p.importantForAccessibility === 'no' || p.accessibilityElementsHidden === true;
    if (head === null) head = n;
    if (n.el === 'Text') {
      const text = (n.children ?? []).filter((c) => typeof c === 'string').join('');
      const color = p.style?.color ?? '';
      texts.push(`${json(text)}${p.accessibilityRole === 'header' ? ' (a heading)' : ''}${color ? ` in ${color}` : ''}`);
      if (!isHidden && p.accessibilityLabel !== undefined && p.accessibilityLabel !== text) spoken.push(`${json(text)} is spoken ${json(p.accessibilityLabel)}`);
      if (isHidden) spoken.push(`${json(text)} is hidden from a screen reader`);
    }
    for (const c of n.children ?? []) walk(c, isHidden);
  };
  nodes.forEach((n) => walk(n, false));
  const one = head?.props?.accessible === true && head.props.accessibilityLabel !== undefined ? `; the row is one stop, read ${json(head.props.accessibilityLabel)}` : '';
  return `${texts.join(' / ')}${one}${spoken.length > 0 ? `; ${spoken.join('; ')}` : ''}`;
}

/** The Screen key of a view, or null. */
const screenKeyOf = (els) => els.find((e) => e.type === 'Screen')?.key ?? null;

async function main() {
  const name = process.argv[2];
  const baseAt = process.argv.indexOf('--base');
  const base = baseAt > 0 ? process.argv[baseAt + 1] : null;
  const languageAt = process.argv.indexOf('--language');
  const language = languageAt > 0 ? process.argv[languageAt + 1] : 'en';
  const openFold = process.argv.includes('--open-fold');
  const writeFigures = process.argv.includes('--write-figures');
  const screen = SCREENS[name];
  if (!screen || !base || !['en', 'es'].includes(language) || (writeFigures && language !== 'en')) {
    console.error(`usage: node scripts/confirm-facts.mjs <${Object.keys(SCREENS).join('|')}> --base <commit> [--language es] [--open-fold] | --write-figures (English only)`);
    process.exit(2);
  }
  const I18N = await appModule('src/i18n/index.ts');
  // Set before the table builds its scenarios, whose button titles come from the string table.
  I18N.setActiveLanguage(language);
  const table = await import(screen.table);
  const units = { ...(await appModule('src/wallet/balances.ts')), ...(await appModule('src/ui/fee-total-figure.ts')), localize: I18N.localize };
  const git = (...args) => execFileSync('git', ['-C', APP_ROOT, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  // Paths relative to the app folder (git runs there): the screen's file and every file of its folder at the base.
  const files = git('ls-tree', '-r', '--name-only', base, '--', table.SCREEN_FILE, table.SCREEN_FOLDER).split('\n').filter(Boolean);
  const overlay = Object.fromEntries(files.map((rel) => [rel, git('show', `${base}:app/${rel}`)]));
  const baseRecord = JSON.parse(git('show', `${base}:app/${screen.fixture}`)).scenarios;
  // The units of each side: for a screen with components of its own to draw, those components taken from that side.
  const scratchDirs = [];
  const unitsOf = async (side) => {
    if (!screen.drawn) return units;
    const { createEvaluator, draw, THEME } = await import('./ui-pieces-eval.mjs');
    const { createSourceQuery } = await import('./source-query.mjs');
    const { createRequire } = await import('node:module');
    const appRequire = createRequire(join(APP_ROOT, 'package.json'));
    const packages = Object.fromEntries(await Promise.all(screen.drawn.packages.map(async (pkg) => [pkg, await import(pathToFileURL(appRequire.resolve(pkg)).href)])));
    const sideOverlay = side === 'base' ? { [screen.drawn.file]: git('show', `${base}:app/${screen.drawn.file}`) } : {};
    const dir = join(APP_ROOT, 'scripts', `.mutants-confirm-facts-${process.pid}-${side}`);
    scratchDirs.push(dir);
    const ev = createEvaluator(createSourceQuery({ overlay: sideOverlay }), dir, { packages });
    const components = Object.fromEntries(await Promise.all(screen.drawn.components.map(async (c) => [c, await ev.component(screen.drawn.file, c)])));
    return { ...units, drawn: { components, draw, THEME } };
  };
  const unitsBase = await unitsOf('base');
  const unitsTree = await unitsOf('tree');
  const treeRecord = JSON.parse(readFileSync(join(APP_ROOT, screen.fixture), 'utf8')).scenarios;

  const failures = [];
  const run = async (scenario, over) => {
    const views = [];
    const trace = await table.runScenario(scenario, { overlay: over, onView: (els) => views.push(els) });
    return { trace, views };
  };
  console.log(`confirm-facts: ${name}, base ${base} (its files: ${files.join(', ')}), language ${language}`);
  if (language !== 'en') console.log('  the flow records are taken in English: the runs are not proved against them in this language');
  const folds = new Map();

  const groups = new Map();
  const shortenedSeen = new Map();
  /** For --write-figures: scenario -> view index -> [[label, the base Row's value], ...], in the tree's order. */
  const figures = {};
  let reviewViews = 0;
  let otherViews = 0;
  const scenarios = table.scenarios();
  for (const [scenarioName, scenario] of Object.entries(scenarios)) {
    const b = await run(scenario, overlay);
    const t = await run(scenario, null);
    if (language !== 'en') {
      // No record in this language (see above).
    } else if (scenarioName in baseRecord) {
      const d = firstEventDifference(baseRecord[scenarioName], b.trace);
      if (d) failures.push(`the base run of "${scenarioName}" is not its record at ${base}: ${d}`);
    } else console.log(`  new since ${base}, no record to prove the base run against: "${scenarioName}"`);
    if (language !== 'en') {
      // As above.
    } else if (!(scenarioName in treeRecord)) failures.push(`the tree's record has no "${scenarioName}"`);
    else {
      const d = firstEventDifference(treeRecord[scenarioName], t.trace);
      if (d) failures.push(`the tree run of "${scenarioName}" is not the tree's record: ${d}`);
    }
    const d = firstEventDifference(stepsOf(b.trace), stepsOf(t.trace));
    if (d) failures.push(`(a) a step differs in "${scenarioName}": ${d}`);
    if (b.views.length !== t.views.length) {
      failures.push(`(a) "${scenarioName}" has ${b.views.length} views on the base and ${t.views.length} on the tree`);
      continue;
    }
    b.views.forEach((bv, i) => {
      const tv = t.views[i];
      const keyB = screenKeyOf(bv);
      const keyT = screenKeyOf(tv);
      if (keyB !== keyT) {
        failures.push(`"${scenarioName}" view ${i}: the base draws ${keyB}, the tree ${keyT}`);
        return;
      }
      const drawnB = b.trace.filter((e) => e[0] === 'drawn')[i];
      const drawnT = t.trace.filter((e) => e[0] === 'drawn')[i];
      const isReview = screen.reviewKeys.includes(keyB) || (screen.reviewView !== undefined && (screen.reviewView(bv, I18N.t) || screen.reviewView(tv, I18N.t)));
      if (!isReview) {
        otherViews += 1;
        if (json(drawnB) !== json(drawnT)) failures.push(`(c) "${scenarioName}" view ${i} (${keyB}) is not a review step and is drawn differently`);
        return;
      }
      reviewViews += 1;
      const fb = factsOfView(bv, unitsBase);
      const ft = factsOfView(tv, unitsTree);
      for (const p of fb.problems) failures.push(`(d) "${scenarioName}" view ${i} (${keyB}), on the base: ${p}`);
      for (const p of ft.problems) failures.push(`(d) "${scenarioName}" view ${i} (${keyT}): ${p}`);
      // The base Row each FeeTotalRow of the tree stands for: the one with its label as the Row shows it (through
      // localize, as the Row of StakingViews does), each Row used once.
      const feeRows = tv.filter((e) => e.type === 'FeeTotalRow');
      if (feeRows.length > 0) {
        const baseRows = bv.filter((e) => e.type === 'Row');
        const used = new Set();
        const pairs = [];
        for (const f of feeRows) {
          const r = baseRows.find((e) => !used.has(e) && units.localize(e.props.label) === f.props.label);
          if (!r) {
            failures.push(`(figures) "${scenarioName}" view ${i} (${keyT}): no Row of the base is labelled ${json(f.props.label)}`);
            continue;
          }
          used.add(r);
          pairs.push([f.props.label, units.localize(r.props.value)]);
        }
        (figures[scenarioName] ??= {})[i] = pairs;
      }
      for (const s of ft.shortened) {
        const k = `${keyT} ${json(s)}`;
        if (!shortenedSeen.has(k)) shortenedSeen.set(k, scenarioName);
      }
      const c = compareFacts(fb.facts, ft.facts);
      const note = (kind, text) => {
        const k = `${keyT}\u0000${kind}\u0000${text}`;
        const g = groups.get(k) ?? { count: 0, first: scenarioName };
        g.count += 1;
        groups.set(k, g);
      };
      c.folded.forEach((f) => note('folded', f));
      c.kept.forEach((f) => note('kept above the fold', f));
      const items = tv.find((e) => e.type === 'ConfirmDetails')?.props.items;
      if (items) {
        const k = `${keyT}\u0000${json(plain(items))}`;
        if (!folds.has(k)) folds.set(k, { key: keyT, items, first: scenarioName });
      }
      c.allowedAdded.forEach((f) => note('added (allowed: the summary)', f));
      c.added.forEach((f) => note('ADDED, NOT ALLOWED', f));
      c.gone.forEach((f) => note('GONE, NOT ALLOWED', f));
      // The order of the tree's facts outside the fold, once per review key.
      note('the tree, in order, outside the fold', ft.facts.filter((f) => !f.folded).map((f) => f.kind === 'text' ? `text:${f.text.slice(0, 40)}` : f.kind === 'row' ? `row:${f.label}` : f.kind).join(' | '));
    });
  }

  if (scratchDirs.length > 0) {
    const { removeScratch } = await import('./ui-pieces-eval.mjs');
    scratchDirs.forEach(removeScratch);
  }
  console.log(`  ${Object.keys(scenarios).length} scenarios; ${reviewViews} review views compared by their facts; ${otherViews} other views compared as drawn`);
  const byKey = [...groups.entries()].map(([k, g]) => [k.split('\u0000'), g]).sort((x, y) => (x[0][0] + x[0][1] + x[0][2]).localeCompare(y[0][0] + y[0][1] + y[0][2]));
  let lastKey = null;
  for (const [[screenKey, kind, text], g] of byKey) {
    if (screenKey !== lastKey) console.log(`\n  ${screenKey}`);
    lastKey = screenKey;
    console.log(`    ${kind}: ${text}  [${g.count} view(s); first in "${g.first}"]`);
    if (kind.includes('NOT ALLOWED')) failures.push(`(b) ${screenKey}: ${kind}: ${text}`);
  }
  if (openFold) await printOpenFolds([...folds.values()], language);
  console.log('\n  fees a FeeTotalRow shortens:');
  if (shortenedSeen.size === 0) console.log('    none');
  for (const [k, first] of shortenedSeen) console.log(`    ${k}  [first in "${first}"]`);
  if (failures.length > 0) {
    console.log('');
    for (const f of failures) console.log(`  FAIL ${f}`);
    console.log(`confirm-facts: ${failures.length} problem(s)`);
    process.exit(1);
  }
  console.log('\nconfirm-facts: the steps are the same, every review fact of the base is in the tree, every other view is drawn as on the base');
  if (writeFigures) {
    const file = join(APP_ROOT, FIGURES_FILE);
    const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    all[name] = { base, views: figures };
    const sorted = Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]]));
    // One [label, value] pair to a line.
    const text = JSON.stringify(sorted, null, 1).replace(/\[\n\s+("(?:[^"\\]|\\.)*"),\n\s+("(?:[^"\\]|\\.)*")\n\s+\]/g, '[$1, $2]');
    writeFileSync(file, `${text}\n`);
    const count = Object.values(figures).reduce((n, v) => n + Object.keys(v).length, 0);
    console.log(`written: ${FIGURES_FILE}, part "${name}" (${count} review views with a fee or total, base ${base})`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
