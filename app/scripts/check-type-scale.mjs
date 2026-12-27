// Entirely OFFLINE: the screens whose font sizes are named by the type scale
// (src/theme-tokens.ts) instead of written as numbers, batch by batch.
//
// The list of finished files and of every place in them that sets a font size
// is scripts/fixtures/type-scale.json. For each place it records the step of
// the scale the place names, the size and weight written there before its
// batch, and the size and weight it is drawn at now. This suite holds:
//
//   1. no font size in a finished file is written any other way than as
//      `typeScale.<step>.fontSize`, with `typeScale` imported from
//      src/theme-tokens.ts (a number, a local constant, a computation or an
//      unknown step all fail, each named by file and line);
//   2. the places found in the finished files are exactly the places of the
//      list, each naming the step the list names, a weight is either written
//      as a string or taken from the same step, and each style's other
//      properties (line height, padding, font family and the rest) are, as
//      source text, the ones the list recorded before the batch;
//   3. the size and weight each place is drawn at, with the type scale as it
//      is loaded, are the ones the list records: a later change of a step's
//      size or weight that would move one of these screens fails here, place
//      by place, until the list is updated on purpose;
//   4. the list itself keeps the rules of the batches: no weight changed;
//      every moved size names the row of the look review's snapping table
//      (TABLE_ROWS below) that moves it, starts from a size of that row, ends
//      on that row's step and moves by at most 2 dp; a size that was not a
//      step's size moved to a nearest step; a size that was a step's size
//      moved only by a row that may move one (the card titles); the moved
//      places are exactly the ones named in SNAPPED below.
//
// A size written outside the finished files and handed in (a spread of an
// object defined in another file) is not a place this suite reads; none of the
// finished files does that.
//
// Each rule is shown to catch a mutant: an overlay of the source tree (no file
// is written), a copy of the tokens module, or a changed copy of the list. A
// mutant whose anchor is missing is reported as a failed check.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-type-scale.mjs

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { APP_ROOT, appSource } from './source-query.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const LIST = JSON.parse(readFileSync(join(HERE, 'fixtures', 'type-scale.json'), 'utf8'));
const TOKENS_REL = 'src/theme-tokens.ts';
const json = (v) => JSON.stringify(v);

/**
 * The rows of the snapping table of the review of the look (its section 6.5)
 * that the batches follow, by the role they name: the sizes a
 * row moves, the step it moves them to, and whether it may move a size that
 * is already a step's size. Only the card titles may: the table moves them
 * from 15 (the body step's size) to the headline step, and the CTO decided on
 * 2026-12-27 that the table is followed there. Every other row moves only
 * sizes that are no step's size.
 */
const TABLE_ROWS = {
  'section title': { from: [17], to: 'title3', movesStepSizes: false },
  'success title': { from: [22, 26], to: 'title1', movesStepSizes: false },
  'card title': { from: [15], to: 'headline', movesStepSizes: true },
};

/**
 * The places whose size moved, as "<file> <place> <before> -> <now> (<step>)".
 * Written here as well as in the list, so that a size moved by an edit of the
 * list alone fails rule 4.
 */
const SNAPPED = [
  'src/ui/confirm-styles.ts confirmStyles.stepTitle 17 -> 18 (title3)',
  'src/ui/confirm-styles.ts confirmStyles.successTitle 26 -> 24 (title1)',
  'src/screens/StakingViews.tsx styles.cardTitle 15 -> 16 (headline)',
  'src/screens/BridgeViews.tsx styles.cardTitle 15 -> 16 (headline)',
  'src/screens/HandleViews.tsx handleStyles.cardTitle 15 -> 16 (headline)',
];

const FILES = LIST.batches.flatMap((b) => b.files);

// ---------------------------------------------------------------------------
// Reading the places of a file
// ---------------------------------------------------------------------------

function strip(node) {
  let n = node;
  while (n && (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertionExpression(n))) n = n.expression;
  return n;
}

const propertyName = (p) => (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null);

/** `typeScale.<step>.<property>` as { step, property }, or null; `local` is the name typeScale is imported under. */
function tokenReference(expr, local) {
  const e = strip(expr);
  if (!e || !ts.isPropertyAccessExpression(e)) return null;
  const inner = strip(e.expression);
  if (!ts.isPropertyAccessExpression(inner) || !ts.isIdentifier(inner.expression) || inner.expression.text !== local) return null;
  return { step: inner.name.text, property: e.name.text };
}

/** The name of the function a node sits in (a declaration, or an arrow or function expression assigned to a const), or 'top level'. */
function enclosingFunction(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name) return p.name.text;
    if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
      let up = p.parent;
      while (up && ts.isCallExpression(up)) up = up.parent;
      if (up && ts.isVariableDeclaration(up) && ts.isIdentifier(up.name)) return up.name.text;
    }
  }
  return 'top level';
}

/** `<const>.<entry>` for a style of `const <const> = StyleSheet.create({ <entry>: {...} })`, or null. */
function styleSheetPlace(object) {
  const pa = object.parent;
  if (!pa || !ts.isPropertyAssignment(pa) || pa.initializer !== object) return null;
  const sheet = pa.parent;
  const call = sheet && sheet.parent;
  if (!call || !ts.isCallExpression(call) || call.arguments[0] !== sheet) return null;
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.getText() !== 'StyleSheet.create') return null;
  const decl = call.parent;
  if (!decl || !ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name)) return null;
  return `${decl.name.text}.${propertyName(pa)}`;
}

/**
 * Every object literal property named fontSize in `rel`, with what it names:
 * { file, place, line, step | problem, weight } where weight is
 * { step } (taken from the scale), { literal }, null (none) or { problem }.
 */
function placesOf(q, rel) {
  const sf = q.parse(rel);
  const imported = q.imports(rel).find((i) => i.imported === 'typeScale' && !i.typeOnly && q.resolveModule(rel, i.module) === TOKENS_REL);
  const local = imported ? imported.local : null;
  const out = [];
  const inlineCount = new Map();
  const visit = (n) => {
    if (ts.isObjectLiteralExpression(n)) {
      const sizes = n.properties.filter((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && propertyName(p) === 'fontSize');
      if (sizes.length > 0) {
        let place = styleSheetPlace(n);
        if (place === null) {
          const fn = enclosingFunction(n);
          const k = (inlineCount.get(fn) ?? 0) + 1;
          inlineCount.set(fn, k);
          place = `${fn}: inline style ${k}`;
        }
        const weights = n.properties.filter((p) => propertyName(p) === 'fontWeight');
        // The style's other properties, each as its source text (spaces taken out), so that
        // a change to anything but the size and the weight of a style that sets a size is seen.
        const others = {};
        for (const p of n.properties) {
          const name = propertyName(p);
          if (name === 'fontSize' || name === 'fontWeight') continue;
          const key = name ?? p.getText().replace(/\s+/g, '');
          others[key] = ts.isPropertyAssignment(p) ? p.initializer.getText().replace(/\s+/g, '') : p.getText().replace(/\s+/g, '');
        }
        let weight = null;
        if (weights.length > 1) weight = { problem: 'fontWeight written twice' };
        else if (weights.length === 1) {
          const w = weights[0];
          if (!ts.isPropertyAssignment(w)) weight = { problem: `fontWeight written as ${w.getText()}` };
          else {
            const init = strip(w.initializer);
            const ref = local ? tokenReference(init, local) : null;
            if (ref && ref.property === 'fontWeight') weight = { step: ref.step };
            else if (ts.isStringLiteralLike(init)) weight = { literal: init.text };
            else weight = { problem: `fontWeight written as ${init.getText()}` };
          }
        }
        for (const p of sizes) {
          const line = sf.getLineAndCharacterOfPosition(p.getStart()).line + 1;
          const row = { file: rel, place, line, weight, others };
          const ref = ts.isPropertyAssignment(p) && local ? tokenReference(p.initializer, local) : null;
          if (sizes.length > 1) row.problem = 'fontSize written twice in one style';
          else if (ref && ref.property === 'fontSize') row.step = ref.step;
          else row.problem = `fontSize written as ${ts.isPropertyAssignment(p) ? strip(p.initializer).getText() : p.getText()}${local ? '' : ' (typeScale is not imported from src/theme-tokens.ts)'}`;
          out.push(row);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** Every place of the finished files, or the files that could not be read. */
function allPlaces(q) {
  const places = [];
  const problems = [];
  for (const rel of FILES) {
    if (!q.exists(rel)) {
      problems.push(`${rel} does not exist`);
      continue;
    }
    places.push(...placesOf(q, rel));
  }
  return { places, problems };
}

// ---------------------------------------------------------------------------
// The rules, each a function of a source query, the loaded scale and the list
// ---------------------------------------------------------------------------

/** Rule 1: every size of the finished files names a step of the scale. */
function literalProblems(q, scale) {
  const { places, problems } = allPlaces(q);
  const out = [...problems];
  for (const p of places) {
    if (p.problem) out.push(`${p.file}:${p.line} (${p.place}): ${p.problem}`);
    else if (!Object.hasOwn(scale, p.step)) out.push(`${p.file}:${p.line} (${p.place}): typeScale.${p.step} is not a step of the scale`);
  }
  return out;
}

/** Rule 1, by the shared scan of source-query.mjs: no fontSize literal (a number or string, also inside a conditional) in the finished files. */
function scanProblems(q) {
  return q.styleLiterals(FILES.filter((rel) => q.exists(rel)), { properties: /^fontSize$/ }).map((r) => `${r.rel}:${r.line} (${r.style ?? r.context}): fontSize ${r.shown}`);
}

/** Rule 2: the places found are the list's, with the list's steps; a weight from the scale comes from the place's own step. */
function placeProblems(q, list) {
  const { places, problems } = allPlaces(q);
  const out = [...problems];
  const key = (p) => `${p.file} ${p.place}`;
  const found = new Map(places.map((p) => [key(p), p]));
  if (found.size !== places.length) out.push('two places of one file have the same name');
  const listed = new Map(list.places.filter((p) => FILES.includes(p.file)).map((p) => [key(p), p]));
  for (const [k, p] of found) {
    const l = listed.get(k);
    if (!l) out.push(`${p.file}:${p.line} ${p.place} sets a font size and is not in the list`);
    else if (p.step !== l.step) out.push(`${p.file}:${p.line} ${p.place} names ${p.step ?? 'no step'}; the list says ${l.step}`);
    if (p.weight?.problem) out.push(`${p.file}:${p.line} ${p.place}: ${p.weight.problem}`);
    else if (p.weight?.step !== undefined && p.weight.step !== p.step) out.push(`${p.file}:${p.line} ${p.place} takes its weight from ${p.weight.step}, its size from ${p.step}`);
    const kind = p.weight === null ? 'none' : p.weight.step !== undefined ? 'token' : 'kept';
    if (l && !p.weight?.problem && kind !== l.weight) out.push(`${p.file}:${p.line} ${p.place}: weight is ${kind}; the list says ${l.weight}`);
    if (l && json(p.others) !== json(l.others)) out.push(`${p.file}:${p.line} ${p.place}: its other properties are ${json(p.others)}; the list says ${json(l.others)}`);
  }
  for (const [k] of listed) if (!found.has(k)) out.push(`${k} is in the list and sets no font size in its file`);
  return out;
}

/** Rule 3: what each place is drawn at, with the scale as loaded, is what the list records as now. */
function drawnProblems(q, scale, list) {
  const { places, problems } = allPlaces(q);
  const out = [...problems];
  const listed = new Map(list.places.map((p) => [`${p.file} ${p.place}`, p]));
  for (const p of places) {
    const l = listed.get(`${p.file} ${p.place}`);
    if (!l || p.problem) continue;
    const step = scale[p.step];
    const size = step?.fontSize;
    const weight = p.weight === null ? undefined : p.weight.literal !== undefined ? p.weight.literal : scale[p.weight.step]?.fontWeight;
    if (size !== l.now.fontSize) out.push(`${p.file} ${p.place} is drawn at ${size} (typeScale.${p.step}); the list says ${l.now.fontSize}`);
    if (weight !== l.now.fontWeight) out.push(`${p.file} ${p.place} is drawn at weight ${weight}; the list says ${l.now.fontWeight}`);
  }
  return out;
}

/** Rule 4: the list keeps the rules of the batches against the loaded scale. */
function listProblems(list, scale) {
  const out = [];
  const sizes = [...new Set(Object.values(scale).map((s) => s.fontSize))];
  const moved = [];
  for (const p of list.places) {
    const name = `${p.file} ${p.place}`;
    const step = scale[p.step];
    if (!step) {
      out.push(`${name}: ${p.step} is not a step of the scale`);
      continue;
    }
    if (p.before.fontWeight !== p.now.fontWeight) out.push(`${name}: weight ${p.before.fontWeight} became ${p.now.fontWeight}`);
    if (p.weight === 'token' && step.fontWeight !== p.now.fontWeight) out.push(`${name}: the weight is said to come from ${p.step}, whose weight is ${step.fontWeight}`);
    if (p.weight === 'kept' && (p.now.fontWeight === undefined || step.fontWeight === p.now.fontWeight)) out.push(`${name}: a kept weight must be one that differs from ${p.step}'s`);
    if (p.weight === 'none' && p.now.fontWeight !== undefined) out.push(`${name}: weight none, but ${p.now.fontWeight} is drawn`);
    if (!['token', 'kept', 'none'].includes(p.weight)) out.push(`${name}: weight is ${p.weight}`);
    if (p.now.fontSize !== step.fontSize) out.push(`${name}: now ${p.now.fontSize}, but ${p.step} is ${step.fontSize}`);
    if (p.before.fontSize === p.now.fontSize) {
      if (p.row !== undefined) out.push(`${name}: names the row "${p.row}" but did not move`);
      continue;
    }
    moved.push(`${name} ${p.before.fontSize} -> ${p.now.fontSize} (${p.step})`);
    const distance = Math.abs(p.now.fontSize - p.before.fontSize);
    const row = Object.hasOwn(TABLE_ROWS, p.row ?? '') ? TABLE_ROWS[p.row] : null;
    if (row === null) out.push(`${name}: moved from ${p.before.fontSize} to ${p.now.fontSize} without a row of the table (it names ${json(p.row)})`);
    else {
      if (!row.from.includes(p.before.fontSize)) out.push(`${name}: the row "${p.row}" does not move ${p.before.fontSize}`);
      if (p.step !== row.to) out.push(`${name}: the row "${p.row}" moves to ${row.to}, not ${p.step}`);
    }
    const stepSize = sizes.includes(p.before.fontSize);
    if (stepSize && !(row && row.movesStepSizes)) out.push(`${name}: ${p.before.fontSize} is a step's size and was moved to ${p.now.fontSize}`);
    if (distance > 2) out.push(`${name}: moved by ${distance} dp, more than 2`);
    if (!stepSize && sizes.some((s) => Math.abs(s - p.before.fontSize) < distance)) out.push(`${name}: a step nearer than ${p.now.fontSize} to ${p.before.fontSize} exists`);
  }
  const want = [...SNAPPED].sort();
  const got = moved.sort();
  if (json(want) !== json(got)) out.push(`the moved places are ${json(got)}; SNAPPED says ${json(want)}`);
  return out;
}

// ---------------------------------------------------------------------------
// The real tree
// ---------------------------------------------------------------------------

const tokens = await import('../src/theme-tokens.ts');
const scale = tokens.typeScale;
const listedPlaces = LIST.places.length;
/** A rule's problems, or the error it threw as its one problem, so that a check fails by its name instead of ending the suite. */
const guarded = (rule) => {
  try {
    return rule();
  } catch (e) {
    return [`the rule threw: ${e && e.message}`];
  }
};

console.log('check-type-scale: the font sizes of the finished files are steps of the type scale');
{
  const l = guarded(() => literalProblems(appSource, scale));
  check(`no font size in the ${FILES.length} finished files (${LIST.batches.map((b) => `batch ${b.batch}: ${b.screens.join(', ')}`).join('; ')}) is written other than as typeScale.<step>.fontSize from src/theme-tokens.ts`,
    l.length === 0, l.join('; '));
  const sc = guarded(() => scanProblems(appSource));
  check('…and the style-literal scan of source-query.mjs finds no fontSize literal in them', sc.length === 0, sc.join('; '));
  const p = guarded(() => placeProblems(appSource, LIST));
  check(`the places that set a font size in those files are exactly the ${listedPlaces} of the list, each naming the list's step, its weight written, taken from its own step, or absent as the list says, and its other properties as the list recorded them before the batch`,
    p.length === 0, p.join('; '));
  const d = guarded(() => drawnProblems(appSource, scale, LIST));
  check('each place is drawn, with the type scale as loaded, at the size and weight the list records',
    d.length === 0, d.join('; '));
  const s = guarded(() => listProblems(LIST, scale));
  check(`the list: no weight changed; the moved sizes are exactly ${SNAPPED.length} (${SNAPPED.join('; ')}), each by a row of the table that moves it, to that row's step and by at most 2 dp; a size that was a step's moved only by the card-title row, any other to a nearest step`,
    s.length === 0, s.join('; '));
}

// ---------------------------------------------------------------------------
// The mutants
// ---------------------------------------------------------------------------

console.log('check-type-scale: mutants');

/** A mutant of the tree: the first `from` in `rel` replaced by `to`; null (and a reason) when the anchor is missing. */
function overlay(rel, from, to) {
  const text = appSource.text(rel);
  if (!text.includes(from)) return { error: `mutation anchor not found in ${rel}: ${from}` };
  return { q: appSource.withOverlay({ [rel]: text.replace(from, to) }) };
}

/** A check that the rule `rule(q)` finds a problem in the mutant, failing by name when the mutant cannot be built. */
function treeMutant(label, rel, from, to, rule, expected) {
  const m = overlay(rel, from, to);
  if (m.error) {
    check(`…mutant caught: ${label}`, false, `the mutant could not be built: ${m.error}`);
    return;
  }
  let found;
  try {
    found = rule(m.q);
  } catch (e) {
    check(`…mutant caught: ${label}`, false, `the rule failed on the mutant: ${e && e.message}`);
    return;
  }
  check(`…mutant caught: ${label}`, found.some((m) => expected.test(m)), `expected ${expected}; found ${json(found)}`);
}

const CONFIRM = 'src/ui/confirm-styles.ts';
treeMutant('a number written again for a size (confirmStyles.hint 13)', CONFIRM,
  '  hint: { fontSize: typeScale.footnote.fontSize,', '  hint: { fontSize: 13,', (q) => literalProblems(q, scale), /confirm-styles\.ts:\d+ \(confirmStyles\.hint\): fontSize written as 13$/);
treeMutant('a number written again for a size, seen by the shared scan (confirmStyles.hint 13)', CONFIRM,
  '  hint: { fontSize: typeScale.footnote.fontSize,', '  hint: { fontSize: 13,', scanProblems, /confirm-styles\.ts:\d+ \(hint\): fontSize 13$/);
treeMutant('a size chosen by a condition in a screen, seen by the shared scan (Lend\'s position title 16 or 18)', 'src/screens/LendViews.tsx',
  "style={[styles.stepTitle, { color: theme.text }]}>{t('lend.position.title')}", "style={[styles.stepTitle, { color: theme.text, fontSize: wide ? 18 : 16 }]}>{t('lend.position.title')}",
  scanProblems, /LendViews\.tsx:\d+ .*fontSize 18/);
treeMutant('a size added inline in a screen (Bridge\'s step title given fontSize 17)', 'src/screens/BridgeScreen.tsx',
  '<Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text }]}><T>Where the transfer is</T></Text>',
  '<Text accessibilityRole="header" style={[styles.stepTitle, { color: theme.text, fontSize: 17 }]}><T>Where the transfer is</T></Text>',
  (q) => literalProblems(q, scale), /BridgeScreen\.tsx:\d+ \(.*: inline style 1\): fontSize written as 17\b/);
treeMutant('a size through a local constant (HandleViews\' note)', 'src/screens/HandleViews.tsx',
  '  note: { fontSize: typeScale.footnote.fontSize, lineHeight: 19 },', '  note: { fontSize: NOTE_SIZE, lineHeight: 19 },', (q) => literalProblems(q, scale), /\(styles\.note\): fontSize written as NOTE_SIZE$/);
treeMutant('a step that is not in the scale (typeScale.small)', 'src/screens/StakingViews.tsx',
  '  rowLabel: { fontSize: typeScale.caption.fontSize,', '  rowLabel: { fontSize: typeScale.small.fontSize,', (q) => literalProblems(q, scale), /typeScale\.small is not a step of the scale/);
treeMutant('typeScale taken from another module', 'src/screens/BridgeViews.tsx',
  "import { typeScale } from '../theme-tokens';", "import { typeScale } from '../theme';", (q) => literalProblems(q, scale), /typeScale is not imported from src\/theme-tokens\.ts/);
treeMutant('a place moved to another step (the success title from title1 to title2)', CONFIRM,
  'successTitle: { fontSize: typeScale.title1.fontSize, fontWeight: typeScale.title1.fontWeight,',
  'successTitle: { fontSize: typeScale.title2.fontSize, fontWeight: typeScale.title2.fontWeight,', (q) => placeProblems(q, LIST), /confirmStyles\.successTitle names title2; the list says title1/);
treeMutant('a weight taken from another step than the size (rowValue: size bodyStrong, weight headline)', 'src/screens/StakingViews.tsx',
  'rowValue: { fontSize: typeScale.bodyStrong.fontSize, fontWeight: typeScale.bodyStrong.fontWeight,',
  'rowValue: { fontSize: typeScale.bodyStrong.fontSize, fontWeight: typeScale.headline.fontWeight,', (q) => placeProblems(q, LIST), /styles\.rowValue takes its weight from headline, its size from bodyStrong/);
treeMutant('a new style that sets a size and is not in the list', 'src/screens/HandleViews.tsx',
  '  lines: { gap: 8 },', '  lines: { gap: 8 },\n  extra: { fontSize: typeScale.body.fontSize },', (q) => placeProblems(q, LIST), /styles\.extra sets a font size and is not in the list/);
treeMutant('a kept weight dropped (Bridge\'s status no longer bold)', 'src/screens/BridgeViews.tsx',
  "  status: { fontSize: typeScale.body.fontSize, fontWeight: '700', flexShrink: 1 },", '  status: { fontSize: typeScale.body.fontSize, flexShrink: 1 },', (q) => placeProblems(q, LIST), /styles\.status: weight is none; the list says kept/);
treeMutant('another property of a style that sets a size changed (Bridge\'s status may no longer shrink)', 'src/screens/BridgeViews.tsx',
  "  status: { fontSize: typeScale.body.fontSize, fontWeight: '700', flexShrink: 1 },", "  status: { fontSize: typeScale.body.fontSize, fontWeight: '700', flexShrink: 0 },", (q) => placeProblems(q, LIST),
  /styles\.status: its other properties are \{"flexShrink":"0"\}/);
treeMutant('the monospace font dropped from a balance row\'s inline style', 'src/screens/StakingViews.tsx',
  'monoFont ? { fontFamily: mono, fontSize: typeScale.footnote.fontSize } : null]', 'monoFont ? { fontSize: typeScale.footnote.fontSize } : null]', (q) => placeProblems(q, LIST),
  /Row: inline style 1: its other properties are \{\}/);
treeMutant('a number written again in the recovery family\'s shared stylesheet (recoveryLayout.title 18)', 'src/components/RecoveryViews.tsx',
  '  title: { fontSize: typeScale.title3.fontSize,', '  title: { fontSize: 18,', (q) => literalProblems(q, scale), /RecoveryViews\.tsx:\d+ \(recoveryLayout\.title\): fontSize written as 18$/);
treeMutant('an inline size added on a borrowing screen (Guardians\' title given fontSize 20)', 'src/screens/GuardiansScreen.tsx',
  'style={[styles.title,', 'style={[{ fontSize: 20 }, styles.title,', scanProblems, /GuardiansScreen\.tsx:\d+ .*fontSize 20$/);
treeMutant('Cold sign\'s heading moved to another step (title3 to title2)', 'src/screens/ColdSignScreen.tsx',
  '    fontSize: typeScale.title3.fontSize,\n    fontWeight: typeScale.title3.fontWeight,', '    fontSize: typeScale.title2.fontSize,\n    fontWeight: typeScale.title2.fontWeight,',
  (q) => placeProblems(q, LIST), /ColdSignScreen\.tsx:\d+ styles\.heading names title2; the list says title3/);
treeMutant('a card title of batch 1 put back at the body step (Handle\'s card title 15)', 'src/screens/HandleViews.tsx',
  '  cardTitle: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight },', "  cardTitle: { fontSize: typeScale.body.fontSize, fontWeight: '700' },",
  (q) => placeProblems(q, LIST), /handleStyles\.cardTitle names body; the list says headline/);
treeMutant('a kept weight changed (confirmStyles.label 600 to 700)', CONFIRM,
  "  label: { fontSize: typeScale.footnote.fontSize, fontWeight: '600',", "  label: { fontSize: typeScale.footnote.fontSize, fontWeight: '700',", (q) => drawnProblems(q, scale, LIST), /confirmStyles\.label is drawn at weight 700; the list says 600/);

// The scale itself changed: a copy of the tokens module.
{
  const loader = mutantLoader({ root: APP_ROOT, tag: 'type-scale' });
  const scaleMutant = async (label, expected, from, to) => {
    let mod;
    try {
      mod = await loader.mutate(TOKENS_REL, [[from, to]]);
    } catch (e) {
      check(`…mutant caught: ${label}`, false, `the mutant could not be built: ${e && e.message}`);
      return;
    }
    const d = guarded(() => drawnProblems(appSource, mod.typeScale, LIST));
    check(`…mutant caught: ${label}`, d.some((m) => expected.test(m)), `expected ${expected}; found ${json(d)}`);
  };
  await scaleMutant('the success title\'s step made smaller (title1 24 to 22)', /confirmStyles\.successTitle is drawn at 22 \(typeScale\.title1\); the list says 24/, '  title1: { fontSize: 24, fontWeight: fontWeight.bold },', '  title1: { fontSize: 22, fontWeight: fontWeight.bold },');
  await scaleMutant('the footnote step made larger (13 to 14)', /StakingViews\.tsx Row: inline style 1 is drawn at 14 \(typeScale\.footnote\); the list says 13/, '  footnote: { fontSize: 13 },', '  footnote: { fontSize: 14 },');
  await scaleMutant('the headline step made larger (16 to 17), which moves the card titles', /StakingViews\.tsx styles\.cardTitle is drawn at 17 \(typeScale\.headline\); the list says 16/, '  headline: { fontSize: 16, fontWeight: fontWeight.bold },', '  headline: { fontSize: 17, fontWeight: fontWeight.bold },');
  await scaleMutant('the tag step made smaller (11 to 10), which moves Cold sign\'s tag', /ColdSignViews\.tsx styles\.tag is drawn at 10 \(typeScale\.tag\); the list says 11/, '  tag: { fontSize: 11, fontWeight: fontWeight.bold },', '  tag: { fontSize: 10, fontWeight: fontWeight.bold },');
  await scaleMutant('the bodyStrong step drawn bold (600 to 700)', /styles\.summary is drawn at weight 700; the list says 600/, '  bodyStrong: { fontSize: 16, fontWeight: fontWeight.semibold },', '  bodyStrong: { fontSize: 16, fontWeight: fontWeight.bold },');
}

// The list changed: each must break rule 4.
{
  const listMutant = (label, expected, change) => {
    const copy = JSON.parse(JSON.stringify(LIST));
    let ok = true;
    try {
      ok = change(copy) !== false;
    } catch (e) {
      check(`…mutant caught: ${label}`, false, `the mutant could not be built: ${e && e.message}`);
      return;
    }
    if (!ok) {
      check(`…mutant caught: ${label}`, false, 'the mutant could not be built: its place is not in the list');
      return;
    }
    const found = guarded(() => listProblems(copy, scale));
    check(`…mutant caught: ${label}`, found.some((m) => expected.test(m)), `expected ${expected}; found ${json(found)}`);
  };
  const at = (copy, file, place) => copy.places.find((p) => p.file === file && p.place === place);
  listMutant('a snap of more than 2 dp recorded (the success title from 27 to 24)', /moved by 3 dp, more than 2/, (c) => {
    const p = at(c, CONFIRM, 'confirmStyles.successTitle');
    if (!p) return false;
    p.before.fontSize = 27;
  });
  listMutant('a size that was a step\'s moved without a row of the table (Bridge\'s status 15 recorded as now 16, headline)', /styles\.status: 15 is a step's size and was moved to 16/, (c) => {
    const p = at(c, 'src/screens/BridgeViews.tsx', 'styles.status');
    if (!p) return false;
    p.step = 'headline';
    p.now.fontSize = 16;
  });
  listMutant('…the same move, named as moved without a row', /styles\.status: moved from 15 to 16 without a row of the table/, (c) => {
    const p = at(c, 'src/screens/BridgeViews.tsx', 'styles.status');
    if (!p) return false;
    p.step = 'headline';
    p.now.fontSize = 16;
  });
  listMutant('a card title\'s move with its row taken away', /StakingViews\.tsx styles\.cardTitle: moved from 15 to 16 without a row of the table/, (c) => {
    const p = at(c, 'src/screens/StakingViews.tsx', 'styles.cardTitle');
    if (!p) return false;
    delete p.row;
  });
  listMutant('a move under a row that does not move that size (the success title under the card-title row)', /successTitle: the row "card title" does not move 26/, (c) => {
    const p = at(c, CONFIRM, 'confirmStyles.successTitle');
    if (!p) return false;
    p.row = 'card title';
  });
  listMutant('a move to another step than its row\'s (a section title moved to headline)', /stepTitle: the row "section title" moves to title3, not headline/, (c) => {
    const p = at(c, CONFIRM, 'confirmStyles.stepTitle');
    if (!p) return false;
    p.step = 'headline';
    p.now.fontSize = 16;
  });
  listMutant('a step\'s size moved by a row that may not move one (confirmStyles.hint 13 recorded as a section title, title3 18)', /confirmStyles\.hint: 13 is a step's size and was moved/, (c) => {
    const p = at(c, CONFIRM, 'confirmStyles.hint');
    if (!p) return false;
    p.row = 'section title';
    p.step = 'title3';
    p.now.fontSize = 18;
  });
  listMutant('a row named on a place that did not move (RecoveryViews\' card title)', /recoveryLayout\.cardTitle: names the row "card title" but did not move/, (c) => {
    const p = at(c, 'src/components/RecoveryViews.tsx', 'recoveryLayout.cardTitle');
    if (!p) return false;
    p.row = 'card title';
  });
  listMutant('a weight changed in the list (rowLabel drawn semibold)', /weight undefined became 600/, (c) => {
    const p = at(c, 'src/screens/StakingViews.tsx', 'styles.rowLabel');
    if (!p) return false;
    p.now.fontWeight = '600';
  });
  listMutant('a size moved by the list alone, not named in SNAPPED (confirmStyles.hint recorded as 12 before)', /the moved places are .*SNAPPED says/, (c) => {
    const p = at(c, CONFIRM, 'confirmStyles.hint');
    if (!p) return false;
    p.before.fontSize = 12;
  });
  listMutant('a snap to a step that is not the nearest (stepTitle 17 recorded as moved to body 15, 2 dp, where 16 and 18 are 1 dp away)', /a step nearer than 15 to 17 exists/, (c) => {
    const p = at(c, CONFIRM, 'confirmStyles.stepTitle');
    if (!p) return false;
    p.step = 'body';
    p.weight = 'kept';
    p.now.fontSize = 15;
  });
}

console.log('');
console.log(`check-type-scale: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
