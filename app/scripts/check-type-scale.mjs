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
//      step's size moved to a nearest step (unless a row that names the place
//      in its `only` list waives that); a size that was a step's size
//      moved only by a row that may move one (the card titles and the
//      inputs); the moved places are exactly the ones named in SNAPPED below;
//   5. the inputs are what the list says they are: a place that names the
//      input row is given, wherever src/ uses it, only to the style of a
//      TextInput (directly, or through a const of the same file), and every
//      place of the finished files that is given to a TextInput is drawn at
//      the body step. A place handed to a component of the app (any prop) is
//      followed one level: when that component's own function draws a
//      TextInput (itself, or as the shared TextField), the place is
//      reported, since this rule does not follow the style further inside
//      it. The one exception is the shared text field
//      (src/ui/TextField.tsx): a style that is the `input` or `label` of a
//      look (a const typed TextFieldLook) handed to <TextField look> is read
//      as given to the style of the TextInput or of the Text it draws, as
//      long as the piece's own source gives look.input to its TextInput's
//      style and look.label to its Text's style and to nothing else (held
//      by a rule of its own, with mutants).
//   6. the styles of the finished files that set no font size are the ones
//      of scripts/fixtures/type-scale-styles.json: every entry of a
//      StyleSheet.create in those files that sets no font size (a card, a
//      row, a radio, a gap) has, property by property as source text with
//      the spaces taken out, the properties the record holds, and the record
//      holds no other style. A change to one of them fails, naming the style
//      and its properties, until the record is changed with it (the failure
//      prints the properties as the record would hold them). The rule does
//      not read a style written on an element (inline) or built by a
//      function, does not resolve a token (`radius.md` is held as that
//      text, not as its value) and does not say which element is given a
//      style; a StyleSheet.create it cannot read (not an object held in a
//      const, or an entry that is not a named object) is reported.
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
const STYLE_RECORD = JSON.parse(readFileSync(join(HERE, 'fixtures', 'type-scale-styles.json'), 'utf8'));
const TOKENS_REL = 'src/theme-tokens.ts';
const json = (v) => JSON.stringify(v);

/**
 * The rows of the snapping table of the review of the look (its section 6.5)
 * that the batches follow, by the role they name: the sizes a
 * row moves, the step it moves them to, and whether it may move a size that
 * is already a step's size. Two rows may, and the CTO decided on 2026-12-27
 * that the table is followed in both: the card titles, from 15 (the body
 * step's size) to the headline step, and the inputs (a style given to a
 * TextInput, rule 5), from 14 (the callout step's size) or 16 to the body
 * step. Every other row moves only sizes that are no step's size.
 *
 * One row is not the table's: 'modal title at 17'. The table moves modal and
 * sheet titles of 17 to title2 (20), which is 3 dp, over the table's own limit
 * of 2 dp; the CTO decided on 2026-12-27 that Activity's modal title at 17
 * goes to title3 (18) instead. The row says so in `departs`, and `only` names
 * the one place it may move, so that it is not taken for the table's row.
 *
 * Two rows are the table's own and name one place each in `only`, so that
 * they are not taken for a row of a role: Home's chain name, from 17 to
 * title3 with its weight of 600 kept (the table puts it beside the section
 * titles, but it is the name on each chain card of Home, not a section
 * title); and Home's stale-price note, from 10 to caption (12). That move is
 * 2 dp, within the table's limit, but the tag step (11) is nearer to 10, so
 * the row departs from the rule that a size which is no step's goes to a
 * nearest step: `nearest: false` waives that rule, and only for a place the
 * row's `only` list names.
 */
const TABLE_ROWS = {
  'section title': { from: [17], to: 'title3', movesStepSizes: false },
  'success title': { from: [22, 26], to: 'title1', movesStepSizes: false },
  'card title': { from: [15], to: 'headline', movesStepSizes: true },
  input: { from: [14, 16], to: 'body', movesStepSizes: true },
  tag: { from: [10, 11], to: 'tag', movesStepSizes: false },
  'modal title at 17': {
    from: [17],
    to: 'title3',
    movesStepSizes: false,
    departs: 'not the table\'s row: the table moves a modal title of 17 to title2 (20), 3 dp, over its own limit of 2 dp; title3 (18) is 1 dp',
    only: ['src/screens/ActivityScreen.tsx styles.modalTitle'],
  },
  'Home chain name': {
    from: [17],
    to: 'title3',
    movesStepSizes: false,
    note: 'the table\'s row for the chain name on Home\'s cards, 17 to title3 with its weight of 600 kept; it is no section title',
    only: ['src/screens/HomeScreen.tsx styles.chainName'],
  },
  'stale-price note': {
    from: [10],
    to: 'caption',
    movesStepSizes: false,
    nearest: false,
    departs: 'the table moves Home\'s stale-price note from 10 to caption (12), 2 dp, although the tag step (11) is nearer',
    only: ['src/screens/HomeScreen.tsx styles.fiatStale'],
  },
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
  'src/components/RecoveryViews.tsx styles.input 14 -> 15 (body)',
  'src/screens/SwapScreen.tsx styles.stepTitle 17 -> 18 (title3)',
  'src/screens/SwapScreen.tsx styles.successTitle 26 -> 24 (title1)',
  'src/screens/ApprovalsScreen.tsx styles.sectionTitle 17 -> 18 (title3)',
  'src/screens/ApprovalsScreen.tsx styles.successTitle 22 -> 24 (title1)',
  'src/screens/UpgradeAccountScreen.tsx styles.successTitle 22 -> 24 (title1)',
  'src/screens/ActivityScreen.tsx styles.modalTitle 17 -> 18 (title3)',
  'src/screens/ActivityScreen.tsx styles.chipText 10 -> 11 (tag)',
  'src/screens/NftsScreen.tsx styles.groupTitle 17 -> 18 (title3)',
  'src/screens/TokensScreen.tsx styles.input 14 -> 15 (body)',
  'src/screens/SolanaTokensScreen.tsx styles.input 14 -> 15 (body)',
  'src/screens/SolanaTokenSendScreen.tsx styles.input 14 -> 15 (body)',
  'src/components/AccountsSection.tsx styles.input 14 -> 15 (body)',
  'src/components/Contacts.tsx styles.input 14 -> 15 (body)',
  'src/screens/BrowserScreen.tsx styles.cardTitle 15 -> 16 (headline)',
  'src/screens/ConnectionsScreen.tsx styles.input 14 -> 15 (body)',
  'src/screens/ConnectionsScreen.tsx styles.cardTitle 15 -> 16 (headline)',
  'src/screens/ContactsScreen.tsx styles.input 14 -> 15 (body)',
  'src/screens/ImportScreen.tsx styles.input 16 -> 15 (body)',
  'src/screens/PriceAlertsScreen.tsx styles.input 16 -> 15 (body)',
  'src/screens/ProveOwnershipScreen.tsx styles.input 14 -> 15 (body)',
  'src/screens/SpendingLimitsScreen.tsx styles.sectionTitle 17 -> 18 (title3)',
  'src/screens/HomeScreen.tsx styles.chainName 17 -> 18 (title3)',
  'src/screens/HomeScreen.tsx styles.fiatStale 10 -> 12 (caption)',
  'src/screens/HomeScreen.tsx styles.tokenBadgeText 10 -> 11 (tag)',
  'src/screens/SendScreen.tsx styles.aaTagText 10 -> 11 (tag)',
  'src/screens/SendScreen.tsx styles.successTitle 26 -> 24 (title1)',
  'src/screens/settings/styles.ts styles.endpointInput 14 -> 15 (body)',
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

/** The properties of a style as source text with the spaces taken out, by name (a spread or a computed name by its own text). */
function styleText(object) {
  const out = {};
  for (const p of object.properties) {
    const name = propertyName(p);
    const key = name ?? p.getText().replace(/\s+/g, '');
    out[key] = ts.isPropertyAssignment(p) ? p.initializer.getText().replace(/\s+/g, '') : p.getText().replace(/\s+/g, '');
  }
  return out;
}

/**
 * Every entry of a StyleSheet.create in `rel` that sets no font size, as
 * { styles: { '<const>.<entry>': { line, properties } }, problems }. An entry
 * that is not written as an object, or a sheet that is not an object held in
 * a const, is a problem: this rule could not read what it draws.
 */
function unsizedStylesOf(q, rel) {
  const sf = q.parse(rel);
  const styles = {};
  const problems = [];
  const lineOf = (n) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.getText() === 'StyleSheet.create') {
      const sheet = n.arguments[0] && strip(n.arguments[0]);
      const decl = n.parent;
      if (!sheet || !ts.isObjectLiteralExpression(sheet) || !decl || !ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name)) {
        problems.push(`${rel}:${lineOf(n)}: a StyleSheet.create that is not an object written in a const, which this rule cannot read`);
      } else {
        for (const entry of sheet.properties) {
          const object = ts.isPropertyAssignment(entry) ? entry.initializer : null;
          const name = propertyName(entry);
          if (object === null || !ts.isObjectLiteralExpression(object) || name === null) {
            problems.push(`${rel}:${lineOf(entry)} (${decl.name.text}): the entry ${entry.getText().slice(0, 40)} is not a named style written as an object, which this rule cannot read`);
            continue;
          }
          if (object.properties.some((p) => propertyName(p) === 'fontSize')) continue;
          const place = styleSheetPlace(object);
          if (Object.hasOwn(styles, place)) problems.push(`${rel}:${lineOf(entry)}: ${place} is written twice`);
          styles[place] = { line: lineOf(entry), properties: styleText(object) };
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { styles, problems };
}

/**
 * Rule 6: every style of a StyleSheet.create of the finished files that sets
 * no font size (a card, a row, a radio, a gap) has, property by property as
 * source text, the properties the style record holds, and the record holds
 * no other style.
 */
function styleRecordProblems(q, record) {
  const out = [];
  for (const rel of Object.keys(record.styles)) if (!FILES.includes(rel)) out.push(`the style record holds ${rel}, which is not a finished file`);
  for (const rel of FILES) {
    if (!q.exists(rel)) {
      out.push(`${rel} does not exist`);
      continue;
    }
    const { styles, problems } = unsizedStylesOf(q, rel);
    out.push(...problems);
    const recorded = record.styles[rel] ?? {};
    for (const [place, s] of Object.entries(styles)) {
      const r = recorded[place];
      if (r === undefined) out.push(`${rel}:${s.line} ${place} sets no font size and is not in the style record; its properties are ${json(s.properties)}`);
      else if (json(s.properties) !== json(r)) out.push(`${rel}:${s.line} ${place}: its properties are ${json(s.properties)}; the style record says ${json(r)}`);
    }
    for (const place of Object.keys(recorded)) if (!Object.hasOwn(styles, place)) out.push(`${rel} ${place} is in the style record and is not a style without a font size in its file`);
  }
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
      if (row.only && !row.only.includes(name)) out.push(`${name}: the row "${p.row}" moves only ${row.only.join(', ')} (${row.departs ?? row.note})`);
    }
    const stepSize = sizes.includes(p.before.fontSize);
    if (stepSize && !(row && row.movesStepSizes)) out.push(`${name}: ${p.before.fontSize} is a step's size and was moved to ${p.now.fontSize}`);
    if (distance > 2) out.push(`${name}: moved by ${distance} dp, more than 2`);
    // A row may waive the nearest step, and only for a place its `only` list names.
    const nearestWaived = row !== null && row.nearest === false && Array.isArray(row.only) && row.only.includes(name);
    if (!stepSize && !nearestWaived && sizes.some((s) => Math.abs(s - p.before.fontSize) < distance)) out.push(`${name}: a step nearer than ${p.now.fontSize} to ${p.before.fontSize} exists`);
  }
  const want = [...SNAPPED].sort();
  const got = moved.sort();
  if (json(want) !== json(got)) out.push(`the moved places are ${json(got)}; SNAPPED says ${json(want)}`);
  return out;
}

/**
 * Whether the shared text field's own function gives `look.input` to the
 * style of the TextInput it draws and `look.label` to the style of the Text
 * it draws, each once and to nothing else: [] when it does, else the
 * problems. Only then does styleUses read a look handed to <TextField look>
 * as given to those two styles.
 */
const TEXT_FIELD_REL = 'src/ui/TextField.tsx';
function textFieldProblems(q) {
  if (!q.exists(TEXT_FIELD_REL)) return [`${TEXT_FIELD_REL} is missing`];
  const sf = q.parse(TEXT_FIELD_REL);
  const fn = sf.statements.find((st) => ts.isFunctionDeclaration(st) && st.name?.text === 'TextField');
  if (!fn) return ['the function TextField was not found'];
  const out = [];
  const reads = { input: [], label: [] };
  const visit = (n) => {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'look' && (n.name.text === 'input' || n.name.text === 'label')) reads[n.name.text].push(n);
    ts.forEachChild(n, visit);
  };
  visit(fn);
  const want = { input: 'TextInput', label: 'Text' };
  for (const [prop, tag] of Object.entries(want)) {
    if (reads[prop].length !== 1) {
      out.push(`look.${prop} is read ${reads[prop].length} times in TextField, not once`);
      continue;
    }
    let attr = null;
    for (let p = reads[prop][0].parent; p && p !== fn; p = p.parent) {
      if (ts.isJsxAttribute(p)) {
        attr = p;
        break;
      }
    }
    const opening = attr?.parent?.parent;
    if (!attr || attr.name.getText(sf) !== 'style' || opening.tagName.getText(sf) !== tag) out.push(`look.${prop} is not given to the style of the ${tag} TextField draws`);
  }
  return out;
}

/**
 * The places that hand a look to the shared text field, by "<file> <name>" of
 * the look's declaration: every `<TextField look={X}>` of src/ with X a plain
 * name, X resolved to its own file's top-level const or through an import.
 */
function lookHandovers(q) {
  const out = new Map();
  for (const rel of q.scanTree('src')) {
    if (!rel.endsWith('.tsx')) continue;
    const sf = q.parse(rel);
    const imports = q.imports(rel);
    const visit = (n) => {
      if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText(sf) === 'TextField') {
        for (const a of n.attributes.properties) {
          if (!ts.isJsxAttribute(a) || a.name.getText(sf) !== 'look' || !a.initializer || !ts.isJsxExpression(a.initializer)) continue;
          const x = a.initializer.expression;
          if (!x || !ts.isIdentifier(x)) continue;
          const imp = imports.find((i) => i.local === x.text && !i.typeOnly);
          const target = imp ? q.resolveModule(rel, imp.module) : rel;
          const key = `${target} ${imp ? imp.imported : x.text}`;
          if (!out.has(key)) out.set(key, []);
          out.get(key).push({ rel, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, tag: 'TextField', attribute: 'look' });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}

/**
 * What the styles of the finished files are given to, by "<file> <sheet>.<entry>":
 * every read of `<sheet>.<entry>` anywhere in src/, where <sheet> is a
 * StyleSheet.create of a finished file (its own const there, or an import of
 * it elsewhere), followed up to the JSX attribute it sits in, also through a
 * const of the same file whose value holds the read (`const inputStyle =
 * [styles.input, …]` handed on as `style={inputStyle}`). Each use is
 * { rel, line, tag, attribute }, with tag null when the read reaches no
 * element (then attribute says where it ended).
 */
function styleUses(q) {
  const finished = new Set(FILES);
  const uses = new Map();
  const handovers = lookHandovers(q);
  const followLooks = textFieldProblems(q).length === 0;
  const add = (key, use) => {
    if (!uses.has(key)) uses.set(key, []);
    uses.get(key).push(use);
  };
  for (const rel of q.scanTree('src')) {
    // A .ts file that declares a look of the text field is read too.
    if (!rel.endsWith('.tsx') && !finished.has(rel) && !q.text(rel).includes('TextFieldLook')) continue;
    const sf = q.parse(rel);
    const sheets = new Map();
    for (const i of q.imports(rel)) {
      if (i.typeOnly || i.imported === 'default' || i.imported === '*') continue;
      const target = q.resolveModule(rel, i.module);
      if (target && finished.has(target)) sheets.set(i.local, { file: target, name: i.imported });
    }
    const consts = new Map();
    const collect = (n) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
        const init = strip(n.initializer);
        if (finished.has(rel) && ts.isCallExpression(init) && init.expression.getText() === 'StyleSheet.create') sheets.set(n.name.text, { file: rel, name: n.name.text });
        else consts.set(n.name.text, [...(consts.get(n.name.text) ?? []), n]);
      }
      ts.forEachChild(n, collect);
    };
    collect(sf);
    const lineOf = (n) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
    // The JSX attribute a node sits in (also inside a function written there,
    // as in `style={({ pressed }) => [...]}`), as a use, or null.
    const attributeOf = (node) => {
      for (let p = node.parent; p; p = p.parent) {
        if (ts.isJsxAttribute(p)) {
          const opening = p.parent.parent;
          return { rel, line: lineOf(opening), tag: opening.tagName.getText(sf), attribute: p.name.getText(sf) };
        }
        if (ts.isVariableDeclaration(p) || ts.isSourceFile(p)) return null;
      }
      return null;
    };
    const declarationOf = (node) => {
      for (let p = node.parent; p; p = p.parent) {
        if (ts.isVariableDeclaration(p)) return p;
        if (ts.isJsxAttribute(p) || ts.isSourceFile(p)) return null;
      }
      return null;
    };
    // The function (or the file) a declaration is visible in.
    const scopeOf = (node) => {
      for (let p = node.parent; p; p = p.parent) if (ts.isFunctionLike(p) || ts.isSourceFile(p)) return p;
      return sf;
    };
    const reads = [];
    const findReads = (n) => {
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && sheets.has(n.expression.text)) reads.push(n);
      ts.forEachChild(n, findReads);
    };
    findReads(sf);
    for (const read of reads) {
      const sheet = sheets.get(read.expression.text);
      const key = `${sheet.file} ${sheet.name}.${read.name.text}`;
      const direct = attributeOf(read);
      if (direct) {
        add(key, direct);
        continue;
      }
      const decl = declarationOf(read);
      if (!decl || !ts.isIdentifier(decl.name) || !(consts.get(decl.name.text) ?? []).includes(decl)) {
        add(key, { rel, line: lineOf(read), tag: null, attribute: 'outside an element' });
        continue;
      }
      const name = decl.name.text;
      // A look of the shared text field: its `input` or `label` style reaches
      // the TextInput's or the Text's style of every <TextField look={name}>,
      // in this file or in one that imports it.
      if (decl.type?.getText(sf) === 'TextFieldLook' && ts.isSourceFile(decl.parent.parent.parent)) {
        let prop = null;
        for (let p = read.parent; p && p !== decl; p = p.parent) {
          if (ts.isPropertyAssignment(p) && p.parent.parent === decl) prop = p.name.getText(sf);
        }
        const given = handovers.get(`${rel} ${name}`) ?? [];
        if (given.length === 0) add(key, { rel, line: lineOf(read), tag: null, attribute: `the look ${name}, which no <TextField look> is given` });
        for (const u of given) {
          if (followLooks && (prop === 'input' || prop === 'label')) add(key, { ...u, tag: prop === 'input' ? 'TextInput' : 'Text', attribute: 'style', via: `<TextField look={${name}}>` });
          else add(key, u);
        }
        continue;
      }
      const handed = [];
      // The reads of the const in its own scope: not a declaration of the
      // name, not a property named the same (`x.card`, `{ card: … }`).
      const findNames = (n) => {
        if (ts.isIdentifier(n) && n.text === name
          && !(ts.isVariableDeclaration(n.parent) && n.parent.name === n)
          && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)
          && !(ts.isPropertyAssignment(n.parent) && n.parent.name === n)) handed.push(n);
        ts.forEachChild(n, findNames);
      };
      findNames(scopeOf(decl));
      if (handed.length === 0) add(key, { rel, line: lineOf(read), tag: null, attribute: `the const ${name}, which nothing reads` });
      for (const h of handed) add(key, attributeOf(h) ?? { rel, line: lineOf(h), tag: null, attribute: `the const ${name}, read outside an element` });
    }
  }
  return uses;
}

/**
 * Whether the component `tag`, as `rel` names it, draws a TextInput in its own
 * function, itself or as the shared TextField that draws one (then `through`
 * says so): { draws, at, through } for a function of the app found (in `rel` itself or
 * through its imports and re-exports), { host: true } for a component of a
 * package (react-native and the rest), or { problem } when it cannot be found.
 */
function componentDraws(q, rel, tag, cache) {
  const key = `${rel} ${tag}`;
  if (cache.has(key)) return cache.get(key);
  let result;
  try {
    const imp = q.imports(rel).find((i) => i.local === tag && !i.typeOnly);
    let def = null;
    if (imp && !imp.module.startsWith('.')) result = { host: true };
    else if (imp) {
      const target = q.resolveModule(rel, imp.module);
      if (target === null) result = { problem: `<${tag}> comes from ${imp.module}, which names no file` };
      else def = q.findExported(target, imp.imported);
    } else def = q.findFunction(rel, tag);
    if (def) {
      let at = null;
      let through = '';
      const look = (n) => {
        if (at === null && (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && ['TextInput', 'TextField'].includes(n.tagName.getText())) {
          at = `${def.rel}:${n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
          if (n.tagName.getText() === 'TextField') through = ' (as the shared TextField)';
        }
        ts.forEachChild(n, look);
      };
      look(def.node);
      result = { draws: at !== null, at, through };
    }
  } catch (e) {
    result = { problem: `<${tag}> could not be followed: ${e && e.message}` };
  }
  cache.set(key, result);
  return result;
}

/** Rule 5: the input row names only styles given to a TextInput, every place given to a TextInput is at the body step, and no place is handed into a component that draws one. */
function inputProblems(q, list, scale) {
  const out = [];
  const uses = styleUses(q);
  const cache = new Map();
  const shown = (u) => `${u.tag === null ? u.attribute : `<${u.tag} ${u.attribute}>`}${u.via ? ` through ${u.via}` : ''} at ${u.rel}:${u.line}`;
  const listed = list.places.filter((p) => FILES.includes(p.file));
  for (const p of listed) {
    const key = `${p.file} ${p.place}`;
    const given = uses.get(key) ?? [];
    const toInput = given.filter((u) => u.tag === 'TextInput' && u.attribute === 'style');
    if (p.row === 'input') {
      if (toInput.length === 0) out.push(`${key} names the row "input" but is given to no TextInput's style`);
      for (const u of given) if (!(u.tag === 'TextInput' && u.attribute === 'style')) out.push(`${key} names the row "input" but is also given to ${shown(u)}`);
    }
    if (toInput.length > 0 && (p.step !== 'body' || p.now.fontSize !== scale.body?.fontSize)) {
      out.push(`${key} is given to ${shown(toInput[0])} and is drawn at ${p.now.fontSize} (${p.step}), not at the body step`);
    }
    for (const u of given) {
      if (u.tag === null || u.tag === 'TextInput' || !/^[A-Z]/.test(u.tag)) continue;
      const c = componentDraws(q, u.rel, u.tag, cache);
      if (c.problem) out.push(`${key} is handed to ${shown(u)}: ${c.problem}`);
      else if (c.draws) out.push(`${key} is handed to ${shown(u)}, whose function draws a TextInput${c.through} at ${c.at}; this rule does not follow a style inside it`);
    }
  }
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
  check(`the list: no weight changed; the moved sizes are exactly ${SNAPPED.length} (${SNAPPED.join('; ')}), each by a row of the table that moves it, to that row's step and by at most 2 dp; a size that was a step's moved only by the card-title or input row, any other to a nearest step unless a row waives it for the one place it names`,
    s.length === 0, s.join('; '));
  const tf = guarded(() => textFieldProblems(appSource));
  check('the shared text field (src/ui/TextField.tsx) gives its look\'s input style to the style of the TextInput it draws and its label style to the style of the Text it draws, each once and to nothing else, so a look handed to it is read as given to those (rule 5)',
    tf.length === 0, tf.join('; '));
  const i = guarded(() => inputProblems(appSource, LIST, scale));
  check('the inputs: a place that names the input row is given, wherever src/ reads it, only to the style of a TextInput, and every place of the finished files given to a TextInput is drawn at the body step, and none is handed to a component of the app whose own function draws a TextInput',
    i.length === 0, i.join('; '));
  const recordedStyles = Object.values(STYLE_RECORD.styles).reduce((n, s) => n + Object.keys(s).length, 0);
  const st = guarded(() => styleRecordProblems(appSource, STYLE_RECORD));
  check(`the styles of those files that set no font size are exactly the ${recordedStyles} of the style record (scripts/fixtures/type-scale-styles.json), each with the properties it records, as source text (rule 6)`,
    st.length === 0, st.join('; '));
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
// The label-and-value rows and network badges of Staking, Send, Swap and the
// other screens of batches 1, 2, 4, 6 and 7 are drawn by the shared pieces;
// their looks (batch 8) hold the styles these rows' mutants are anchored in.
const ROW_LOOKS = 'src/ui/detail-row-looks.ts';
const BADGE_LOOKS = 'src/ui/network-badge-looks.ts';
treeMutant('a step that is not in the scale (typeScale.small)', ROW_LOOKS,
  '  strongLabel: { fontSize: typeScale.caption.fontSize,', '  strongLabel: { fontSize: typeScale.small.fontSize,', (q) => literalProblems(q, scale), /typeScale\.small is not a step of the scale/);
treeMutant('typeScale taken from another module', 'src/screens/BridgeViews.tsx',
  "import { layout, radius, typeScale } from '../theme-tokens';", "import { layout, radius, typeScale } from '../theme';", (q) => literalProblems(q, scale), /typeScale is not imported from src\/theme-tokens\.ts/);
treeMutant('a place moved to another step (the success title from title1 to title2)', CONFIRM,
  'successTitle: { fontSize: typeScale.title1.fontSize, fontWeight: typeScale.title1.fontWeight,',
  'successTitle: { fontSize: typeScale.title2.fontSize, fontWeight: typeScale.title2.fontWeight,', (q) => placeProblems(q, LIST), /confirmStyles\.successTitle names title2; the list says title1/);
treeMutant('a weight taken from another step than the size (the shared strong row\'s value: size bodyStrong, weight headline)', ROW_LOOKS,
  'strongValue: { fontSize: typeScale.bodyStrong.fontSize, fontWeight: typeScale.bodyStrong.fontWeight,',
  'strongValue: { fontSize: typeScale.bodyStrong.fontSize, fontWeight: typeScale.headline.fontWeight,', (q) => placeProblems(q, LIST), /styles\.strongValue takes its weight from headline, its size from bodyStrong/);
treeMutant('a new style that sets a size and is not in the list', 'src/screens/HandleViews.tsx',
  '  lines: { gap: 8 },', '  lines: { gap: 8 },\n  extra: { fontSize: typeScale.body.fontSize },', (q) => placeProblems(q, LIST), /styles\.extra sets a font size and is not in the list/);
treeMutant('a kept weight dropped (Bridge\'s status no longer bold)', 'src/screens/BridgeViews.tsx',
  "  status: { fontSize: typeScale.body.fontSize, fontWeight: '700', flexShrink: 1 },", '  status: { fontSize: typeScale.body.fontSize, flexShrink: 1 },', (q) => placeProblems(q, LIST), /styles\.status: weight is none; the list says kept/);
treeMutant('another property of a style that sets a size changed (Bridge\'s status may no longer shrink)', 'src/screens/BridgeViews.tsx',
  "  status: { fontSize: typeScale.body.fontSize, fontWeight: '700', flexShrink: 1 },", "  status: { fontSize: typeScale.body.fontSize, fontWeight: '700', flexShrink: 0 },", (q) => placeProblems(q, LIST),
  /styles\.status: its other properties are \{"flexShrink":"0"\}/);
treeMutant('the monospace font dropped from the shared row\'s monospaced value (a balance row\'s address)', ROW_LOOKS,
  '  monoValue: { fontFamily: mono, fontSize: typeScale.footnote.fontSize },', '  monoValue: { fontSize: typeScale.footnote.fontSize },', (q) => placeProblems(q, LIST),
  /styles\.monoValue: its other properties are \{\}/);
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
// The shared confirm components.
const RECOVERY = 'src/components/RecoveryViews.tsx';
const NOTE = 'src/components/TransactionNoteField.tsx';
// The text fields are drawn by the shared TextField from a look: the mutants
// change the look's input or label style.
const PASTE_LOOK = "const FIELD_LOOK: TextFieldLook = { label: styles.hint, input: styles.input, fill: 'card' };";
const NOTE_LOOK = "const FIELD_LOOK: TextFieldLook = { label: styles.label, input: styles.input, fill: 'card' };";
const THROUGH = (look) => ` through <TextField look=\\{${look}\\}>`;
treeMutant('a number written again in a shared confirm component (AaDepositNote\'s label 12)', 'src/components/AaDepositNote.tsx',
  '  label: {\n    fontSize: typeScale.caption.fontSize,', '  label: {\n    fontSize: 12,', (q) => literalProblems(q, scale), /AaDepositNote\.tsx:\d+ \(styles\.label\): fontSize written as 12$/);
treeMutant('a number written again in a shared confirm component, seen by the shared scan (SpendingPolicyViews\' warning 14)', 'src/components/SpendingPolicyViews.tsx',
  '  warning: {\n    fontSize: typeScale.callout.fontSize,', '  warning: {\n    fontSize: 14,', scanProblems, /SpendingPolicyViews\.tsx:\d+ \(warning\): fontSize 14$/);
treeMutant('a shared confirm component\'s place moved to another step (the pending list\'s heading from headline to title3)', 'src/components/PendingTransactions.tsx',
  '  heading: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight },', '  heading: { fontSize: typeScale.title3.fontSize, fontWeight: typeScale.title3.fontWeight },',
  (q) => placeProblems(q, LIST), /PendingTransactions\.tsx:\d+ styles\.heading names title3; the list says headline/);
treeMutant('a kept weight dropped in a shared confirm component (the risk title no longer semibold)', 'src/components/RiskWarnings.tsx',
  "  title: {\n    fontSize: typeScale.body.fontSize,\n    fontWeight: '600',\n", '  title: {\n    fontSize: typeScale.body.fontSize,\n',
  (q) => placeProblems(q, LIST), /RiskWarnings\.tsx:\d+ styles\.title: weight is none; the list says kept/);
treeMutant('the recovery paste box put back at the callout step', RECOVERY,
  'paddingVertical: 10, fontSize: typeScale.body.fontSize, minHeight: 90,', 'paddingVertical: 10, fontSize: typeScale.callout.fontSize, minHeight: 90,',
  (q) => placeProblems(q, LIST), /RecoveryViews\.tsx:\d+ styles\.input names callout; the list says body/);
treeMutant('the paste box\'s TextInput given another style than the one the input row names (its look\'s input)', RECOVERY, PASTE_LOOK, PASTE_LOOK.replace('input: styles.input', 'input: styles.hint'),
  (q) => inputProblems(q, LIST, scale), /RecoveryViews\.tsx styles\.input names the row "input" but is given to no TextInput's style/);
treeMutant('…the same change, seen as a footnote-sized style given to a TextInput through the look', RECOVERY, PASTE_LOOK, PASTE_LOOK.replace('input: styles.input', 'input: styles.hint'),
  (q) => inputProblems(q, LIST, scale), new RegExp(`RecoveryViews\\.tsx styles\\.hint is given to <TextInput style>${THROUGH('FIELD_LOOK')} at src/components/RecoveryViews\\.tsx:\\d+ and is drawn at 13 \\(footnote\\), not at the body step`));
treeMutant('the input row\'s style also given to a Text (the paste box\'s label, through its look)', RECOVERY,
  PASTE_LOOK, PASTE_LOOK.replace('label: styles.hint', 'label: [styles.input, styles.hint]'),
  (q) => inputProblems(q, LIST, scale), new RegExp(`RecoveryViews\\.tsx styles\\.input names the row "input" but is also given to <Text style>${THROUGH('FIELD_LOOK')} at src/components/RecoveryViews\\.tsx:\\d+`));
treeMutant('a look typed no more as a look of the text field (not followed: the piece then draws the TextInput the rule cannot see into)', RECOVERY,
  PASTE_LOOK, PASTE_LOOK.replace('const FIELD_LOOK: TextFieldLook =', 'const FIELD_LOOK ='),
  (q) => inputProblems(q, LIST, scale), /RecoveryViews\.tsx styles\.input names the row "input" but is also given to <TextField look> at src\/components\/RecoveryViews\.tsx:\d+/);
treeMutant('a look handed to no text field (the paste box given another look)', RECOVERY,
  '        look={FIELD_LOOK}\n', '        look={recoveryCardFieldLook}\n',
  (q) => inputProblems(q, LIST, scale), /RecoveryViews\.tsx styles\.input names the row "input" but is also given to the look FIELD_LOOK, which no <TextField look> is given at src\/components\/RecoveryViews\.tsx:\d+/);
treeMutant('the input row\'s style read into a const that no element is given', RECOVERY,
  'export const recoveryLayout', 'export const pasteFont = () => styles.input.fontSize;\nexport const recoveryLayout',
  (q) => inputProblems(q, LIST, scale), /styles\.input names the row "input" but is also given to the const pasteFont, which nothing reads at src\/components\/RecoveryViews\.tsx:\d+/);
treeMutant('the note field\'s TextInput given its hint style (through its look)', NOTE, NOTE_LOOK, NOTE_LOOK.replace('input: styles.input', 'input: styles.hint'),
  (q) => inputProblems(q, LIST, scale), new RegExp(`TransactionNoteField\\.tsx styles\\.hint is given to <TextInput style>${THROUGH('FIELD_LOOK')} at src/components/TransactionNoteField\\.tsx:\\d+ and is drawn at 13 \\(footnote\\), not at the body step`));
treeMutant('a TextInput given a smaller style through a look of another file (the confirm screens\' shared look given the hint style, seen on the first of their fields)', 'src/ui/text-field-looks.ts',
  'input: confirmStyles.input,', 'input: confirmStyles.hint,',
  (q) => inputProblems(q, LIST, scale), new RegExp(`confirm-styles\\.ts confirmStyles\\.hint is given to <TextInput style>${THROUGH('confirmFieldLook')} at src/screens/(Bridge|Handle|Lend|Staking)Screen\\.tsx:\\d+ and is drawn at 13 \\(footnote\\), not at the body step`));
// The rule reads a look through the piece only while the piece gives
// look.input to its TextInput's style and look.label to its Text's style.
for (const [label, from, to, expected] of [
  ['the piece giving the look\'s input style to its Text', '[look.label, { color: theme.textMuted }]', '[look.input, { color: theme.textMuted }]', /look\.label is read 0 times in TextField, not once/],
  ['the piece giving the look\'s input style to nothing', '          look.input,\n', '', /look\.input is read 0 times in TextField, not once/],
  ['the piece giving the look\'s label style to its TextInput as well', '          look.input,\n', '          look.input,\n          look.label,\n', /look\.label is read 2 times in TextField, not once/],
  ['the piece giving the look\'s input style to another prop of its TextInput', '        {...input}\n        style={[\n          look.input,\n', '        {...input}\n        selectionColor={look.input}\n        style={[\n', /look\.input is not given to the style of the TextInput TextField draws/],
]) {
  treeMutant(`${label} (the rule of the piece)`, 'src/ui/TextField.tsx', from, to, (q) => textFieldProblems(q), expected);
  treeMutant(`…${label}: no look is followed through it, so the paste box\'s input row is reported`, 'src/ui/TextField.tsx', from, to, (q) => inputProblems(q, LIST, scale),
    /RecoveryViews\.tsx styles\.input names the row "input" but is given to no TextInput's style/);
}

// The confirm screens with their own stylesheets.
const SWAP = 'src/screens/SwapScreen.tsx';
const APPROVALS = 'src/screens/ApprovalsScreen.tsx';
treeMutant('a number written again for a moved size (Swap\'s success title 26)', SWAP,
  '  successTitle: {\n    fontSize: typeScale.title1.fontSize,', '  successTitle: {\n    fontSize: 26,', (q) => literalProblems(q, scale), /SwapScreen\.tsx:\d+ \(styles\.successTitle\): fontSize written as 26$/);
treeMutant('a number written again in the monospace style of Approvals\' rows, seen by the shared scan (monoText 13)', APPROVALS,
  '  monoText: {\n    fontFamily: mono,\n    fontSize: typeScale.footnote.fontSize,', '  monoText: {\n    fontFamily: mono,\n    fontSize: 13,', scanProblems, /ApprovalsScreen\.tsx:\d+ .*fontSize 13$/);
treeMutant('a section title put back below title3 (Approvals\' section title at headline)', APPROVALS,
  '    fontSize: typeScale.title3.fontSize,\n    fontWeight: typeScale.title3.fontWeight,', '    fontSize: typeScale.headline.fontSize,\n    fontWeight: typeScale.headline.fontWeight,',
  (q) => placeProblems(q, LIST), /ApprovalsScreen\.tsx:\d+ styles\.sectionTitle names headline; the list says title3/);
treeMutant('a kept weight of 400 dropped (Approvals\' kind)', APPROVALS,
  "    fontSize: typeScale.footnote.fontSize,\n    fontWeight: '400',\n", '    fontSize: typeScale.footnote.fontSize,\n',
  (q) => placeProblems(q, LIST), /ApprovalsScreen\.tsx:\d+ styles\.kind: weight is none; the list says kept/);
treeMutant('Sessions\' inputs put at the callout step', 'src/screens/SessionsScreen.tsx',
  'paddingVertical: 10, fontSize: typeScale.body.fontSize },', 'paddingVertical: 10, fontSize: typeScale.callout.fontSize },',
  (q) => placeProblems(q, LIST), /SessionsScreen\.tsx:\d+ styles\.input names callout; the list says body/);
treeMutant('the DCA form\'s TextInputs given the hint style through their look', 'src/screens/DcaViews.tsx',
  "const FIELD_LOOK: TextFieldLook = { label: styles.label, input: styles.input,", "const FIELD_LOOK: TextFieldLook = { label: styles.label, input: styles.hint,",
  (q) => inputProblems(q, LIST, scale), new RegExp(`DcaViews\\.tsx styles\\.hint is given to <TextInput style>${THROUGH('FIELD_LOOK')} at src/screens/DcaViews\\.tsx:\\d+ and is drawn at 13 \\(footnote\\), not at the body step`));
treeMutant('a place handed into a component whose function draws a TextInput (Swap\'s hint given to the note field)', SWAP,
  '<TransactionNoteField network={sentNetwork} txid={aaResult.txHash}', '<TransactionNoteField labelStyle={styles.hint} network={sentNetwork} txid={aaResult.txHash}',
  (q) => inputProblems(q, LIST, scale), /SwapScreen\.tsx styles\.hint is handed to <TransactionNoteField labelStyle> at src\/screens\/SwapScreen\.tsx:\d+, whose function draws a TextInput \(as the shared TextField\) at src\/components\/TransactionNoteField\.tsx:\d+/);
// The app's ScrollView is a forwardRef the rule cannot read as a function;
// the watch-only gate still draws it directly (the screens draw it through
// the shared Screen piece, a plain function the rule follows).
treeMutant('a place handed into a component this rule cannot follow (the watch-only gate\'s hint given to the app\'s ScrollView)', 'src/components/WatchOnlyGate.tsx',
  '<ScrollView contentContainerStyle={styles.body}>', '<ScrollView contentContainerStyle={[styles.body, styles.hint]}>',
  (q) => inputProblems(q, LIST, scale), /WatchOnlyGate\.tsx styles\.hint is handed to <ScrollView contentContainerStyle> at .*: <ScrollView> could not be followed/);

// The lists.
const ACTIVITY = 'src/screens/ActivityScreen.tsx';
treeMutant('a number written again for a moved size (Activity\'s status chip 10)', ACTIVITY,
  '  chipText: {\n    fontSize: typeScale.tag.fontSize,', '  chipText: {\n    fontSize: 10,', (q) => literalProblems(q, scale), /ActivityScreen\.tsx:\d+ \(styles\.chipText\): fontSize written as 10$/);
treeMutant('a number written again, seen by the shared scan (Tokens\' input 14)', 'src/screens/TokensScreen.tsx',
  '    paddingHorizontal: 12,\n    fontSize: typeScale.body.fontSize,', '    paddingHorizontal: 12,\n    fontSize: 14,', scanProblems, /TokensScreen\.tsx:\d+ \(input\): fontSize 14$/);
treeMutant('Activity\'s unavailable mark named by another step (title1)', ACTIVITY,
  '  unavailableMark: {\n    fontSize: typeScale.display.fontSize,', '  unavailableMark: {\n    fontSize: typeScale.title1.fontSize,',
  (q) => placeProblems(q, LIST), /ActivityScreen\.tsx:\d+ styles\.unavailableMark names title1; the list says display/);
treeMutant('the Solana send form\'s TextInputs given the hint style through their look', 'src/screens/SolanaTokenSendScreen.tsx',
  "const FIELD_LOOK: TextFieldLook = { label: styles.hint, input: styles.input,", "const FIELD_LOOK: TextFieldLook = { label: styles.hint, input: styles.hint,",
  (q) => inputProblems(q, LIST, scale), new RegExp(`SolanaTokenSendScreen\\.tsx styles\\.hint is given to <TextInput style>${THROUGH('FIELD_LOOK')} at src/screens/SolanaTokenSendScreen\\.tsx:\\d+ and is drawn at 13 \\(footnote\\), not at the body step`));

// The remaining screens and shared components.
// The connected app approval sheet's styles, its signing bodies' rows and its frame (the title).
const WC_STYLES = 'src/components/wc-approval-sheet/styles.ts';
const WC_SIGN_IN = 'src/components/wc-approval-sheet/PersonalSignBody.tsx';
const WC_FRAME = 'src/components/wc-approval-sheet/frame.tsx';
const LIMITS = 'src/screens/SpendingLimitsScreen.tsx';
const BROWSER = 'src/screens/BrowserScreen.tsx';
const IMPORT = 'src/screens/ImportScreen.tsx';
treeMutant('a number written again in the connected app approval sheet (its hint 13)', WC_STYLES,
  '  hint: {\n    fontSize: typeScale.footnote.fontSize,', '  hint: {\n    fontSize: 13,', (q) => literalProblems(q, scale), /wc-approval-sheet\/styles\.ts:\d+ \(styles\.hint\): fontSize written as 13$/);
treeMutant('a number written again in a row\'s inline monospace style of the approval sheet, seen by the shared scan (13)', WC_SIGN_IN,
  'row.mono ? { fontFamily: mono, fontSize: typeScale.footnote.fontSize } : null', 'row.mono ? { fontFamily: mono, fontSize: 13 } : null', scanProblems, /wc-approval-sheet\/PersonalSignBody\.tsx:\d+ .*fontSize 13$/);
treeMutant('a size added inline on an element (the approval sheet\'s title given fontSize 22)', WC_FRAME,
  '<Text accessibilityRole="header" style={[styles.modalTitle, { color: theme.text }]}>{title}</Text>',
  '<Text accessibilityRole="header" style={[styles.modalTitle, { color: theme.text, fontSize: 22 }]}>{title}</Text>',
  (q) => literalProblems(q, scale), /wc-approval-sheet\/frame\.tsx:\d+ \(.*: inline style \d+\): fontSize written as 22\b/);
treeMutant('…the same, seen by the shared scan', WC_FRAME,
  '<Text accessibilityRole="header" style={[styles.modalTitle, { color: theme.text }]}>{title}</Text>',
  '<Text accessibilityRole="header" style={[styles.modalTitle, { color: theme.text, fontSize: 22 }]}>{title}</Text>',
  scanProblems, /wc-approval-sheet\/frame\.tsx:\d+ .*fontSize 22$/);
treeMutant('a moved size written back as its number (Spending limits\' section title 17)', LIMITS,
  '  sectionTitle: {\n    fontSize: typeScale.title3.fontSize,', '  sectionTitle: {\n    fontSize: 17,', (q) => literalProblems(q, scale), /SpendingLimitsScreen\.tsx:\d+ \(styles\.sectionTitle\): fontSize written as 17$/);
treeMutant('a place at another step (Spending limits\' section title at headline)', LIMITS,
  '  sectionTitle: {\n    fontSize: typeScale.title3.fontSize,', '  sectionTitle: {\n    fontSize: typeScale.headline.fontSize,',
  (q) => placeProblems(q, LIST), /SpendingLimitsScreen\.tsx:\d+ styles\.sectionTitle names headline; the list says title3/);
treeMutant('a weight taken from another step than the size (Spending limits\' card title: size bodyStrong, weight headline)', LIMITS,
  '    fontSize: typeScale.bodyStrong.fontSize,\n    fontWeight: typeScale.bodyStrong.fontWeight,', '    fontSize: typeScale.bodyStrong.fontSize,\n    fontWeight: typeScale.headline.fontWeight,',
  (q) => placeProblems(q, LIST), /SpendingLimitsScreen\.tsx:\d+ styles\.cardTitle takes its weight from headline, its size from bodyStrong/);
treeMutant('a kept weight taken from the step where it is written (Browser\'s card title 600 made headline\'s 700)', BROWSER,
  "  cardTitle: { fontSize: typeScale.headline.fontSize, fontWeight: '600' },", '  cardTitle: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight },',
  (q) => placeProblems(q, LIST), /BrowserScreen\.tsx:\d+ styles\.cardTitle: weight is token; the list says kept/);
treeMutant('…the same, seen as drawn at another weight', BROWSER,
  "  cardTitle: { fontSize: typeScale.headline.fontSize, fontWeight: '600' },", '  cardTitle: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight },',
  (q) => drawnProblems(q, scale, LIST), /BrowserScreen\.tsx styles\.cardTitle is drawn at weight 700; the list says 600/);
treeMutant('a text field at another step (the recovery phrase box at bodyStrong, its size before)', IMPORT,
  '    padding: 14,\n    fontSize: typeScale.body.fontSize,', '    padding: 14,\n    fontSize: typeScale.bodyStrong.fontSize,',
  (q) => placeProblems(q, LIST), /ImportScreen\.tsx:\d+ styles\.input names bodyStrong; the list says body/);
treeMutant('a text field given a smaller style (Price alerts\' price field given the hint style through its look)', 'src/screens/PriceAlertsScreen.tsx',
  "const FIELD_LOOK: TextFieldLook = { label: styles.hint, input: styles.input,", "const FIELD_LOOK: TextFieldLook = { label: styles.hint, input: styles.hint,",
  (q) => inputProblems(q, LIST, scale), new RegExp(`PriceAlertsScreen\\.tsx styles\\.hint is given to <TextInput style>${THROUGH('FIELD_LOOK')} at src/screens/PriceAlertsScreen\\.tsx:\\d+ and is drawn at 13 \\(footnote\\), not at the body step`));
treeMutant('a number written again for a text field, seen by the shared scan (Contacts\' name field 14)', 'src/screens/ContactsScreen.tsx',
  '    paddingHorizontal: 12,\n    fontSize: typeScale.body.fontSize,', '    paddingHorizontal: 12,\n    fontSize: 14,', scanProblems, /ContactsScreen\.tsx:\d+ \(input\): fontSize 14$/);

// Home, and the readiness card and word grid of components.tsx.
const HOME = 'src/screens/HomeScreen.tsx';
const COMPONENTS = 'src/components.tsx';
treeMutant('a moved size written back as its number (Home\'s chain name 17)', HOME,
  '  chainName: {\n    fontSize: typeScale.title3.fontSize,', '  chainName: {\n    fontSize: 17,', (q) => literalProblems(q, scale), /HomeScreen\.tsx:\d+ \(styles\.chainName\): fontSize written as 17$/);
treeMutant('a number written again, seen by the shared scan (Home\'s token badge 10)', HOME,
  '  tokenBadgeText: {\n    fontSize: typeScale.tag.fontSize,', '  tokenBadgeText: {\n    fontSize: 10,', scanProblems, /HomeScreen\.tsx:\d+ \(tokenBadgeText\): fontSize 10$/);
treeMutant('a place at another step (Home\'s balance at headline, the same size drawn bold)', HOME,
  '  balance: {\n    fontSize: typeScale.bodyStrong.fontSize,\n    fontWeight: typeScale.bodyStrong.fontWeight,', '  balance: {\n    fontSize: typeScale.headline.fontSize,\n    fontWeight: typeScale.headline.fontWeight,',
  (q) => placeProblems(q, LIST), /HomeScreen\.tsx:\d+ styles\.balance names headline; the list says bodyStrong/);
treeMutant('a kept weight taken from the step where it is written (Home\'s chain name 600 made title3\'s 700)', HOME,
  "    fontSize: typeScale.title3.fontSize,\n    fontWeight: '600',", '    fontSize: typeScale.title3.fontSize,\n    fontWeight: typeScale.title3.fontWeight,',
  (q) => placeProblems(q, LIST), /HomeScreen\.tsx:\d+ styles\.chainName: weight is token; the list says kept/);
treeMutant('…the same, seen as drawn at another weight', HOME,
  "    fontSize: typeScale.title3.fontSize,\n    fontWeight: '600',", '    fontSize: typeScale.title3.fontSize,\n    fontWeight: typeScale.title3.fontWeight,',
  (q) => drawnProblems(q, scale, LIST), /HomeScreen\.tsx styles\.chainName is drawn at weight 700; the list says 600/);
treeMutant('a new literal on an element (the stale-price note given fontSize 10 inline)', HOME,
  '<Text style={[styles.fiatStale, { color: theme.textMuted }]} numberOfLines={1}>', '<Text style={[styles.fiatStale, { color: theme.textMuted, fontSize: 10 }]} numberOfLines={1}>',
  (q) => literalProblems(q, scale), /HomeScreen\.tsx:\d+ \(BalanceCell: inline style 1\): fontSize written as 10\b/);
treeMutant('…the same, seen by the shared scan', HOME,
  '<Text style={[styles.fiatStale, { color: theme.textMuted }]} numberOfLines={1}>', '<Text style={[styles.fiatStale, { color: theme.textMuted, fontSize: 10 }]} numberOfLines={1}>',
  scanProblems, /HomeScreen\.tsx:\d+ .*fontSize 10$/);
treeMutant('the stale-price note put at the tag step, the nearest to its 10', HOME,
  '  fiatStale: {\n    fontSize: typeScale.caption.fontSize,', '  fiatStale: {\n    fontSize: typeScale.tag.fontSize,',
  (q) => placeProblems(q, LIST), /HomeScreen\.tsx:\d+ styles\.fiatStale names tag; the list says caption/);
treeMutant('a number written again in components.tsx (the readiness card\'s hint 13)', COMPONENTS,
  '  readinessHint: {\n    fontSize: typeScale.footnote.fontSize,', '  readinessHint: {\n    fontSize: 13,', (q) => literalProblems(q, scale), /components\.tsx:\d+ \(styles\.readinessHint\): fontSize written as 13$/);
treeMutant('a kept weight dropped in components.tsx (a phrase word no longer 500)', COMPONENTS,
  "  word: {\n    fontSize: typeScale.body.fontSize,\n    fontWeight: '500',\n", '  word: {\n    fontSize: typeScale.body.fontSize,\n',
  (q) => placeProblems(q, LIST), /components\.tsx:\d+ styles\.word: weight is none; the list says kept/);
treeMutant('a place of components.tsx at another step (the readiness card\'s title at headline)', COMPONENTS,
  '  readinessTitle: {\n    fontSize: typeScale.body.fontSize,', '  readinessTitle: {\n    fontSize: typeScale.headline.fontSize,',
  (q) => placeProblems(q, LIST), /components\.tsx:\d+ styles\.readinessTitle names headline; the list says body/);

// Send.
const SEND = 'src/screens/SendScreen.tsx';
treeMutant('a moved size written back as its number (Send\'s success title 26)', SEND,
  '  successTitle: {\n    fontSize: typeScale.title1.fontSize,', '  successTitle: {\n    fontSize: 26,', (q) => literalProblems(q, scale), /SendScreen\.tsx:\d+ \(styles\.successTitle\): fontSize written as 26$/);
treeMutant('a number written again in the shared row\'s monospaced value, seen by the shared scan (Send\'s rows, 13)', ROW_LOOKS,
  '  monoValue: { fontFamily: mono, fontSize: typeScale.footnote.fontSize },', '  monoValue: { fontFamily: mono, fontSize: 13 },', scanProblems, /detail-row-looks\.ts:\d+ .*fontSize 13$/);
treeMutant('a place at another step (Send\'s smart-account tag at caption)', SEND,
  '  aaTagText: {\n    fontSize: typeScale.tag.fontSize,', '  aaTagText: {\n    fontSize: typeScale.caption.fontSize,',
  (q) => placeProblems(q, LIST), /SendScreen\.tsx:\d+ styles\.aaTagText names caption; the list says tag/);
treeMutant('…the same, seen as drawn at another weight (Send\'s row value, through the shared strong look, at 700)', ROW_LOOKS,
  'strongValue: { fontSize: typeScale.bodyStrong.fontSize, fontWeight: typeScale.bodyStrong.fontWeight,',
  'strongValue: { fontSize: typeScale.bodyStrong.fontSize, fontWeight: typeScale.headline.fontWeight,', (q) => drawnProblems(q, scale, LIST), /detail-row-looks\.ts styles\.strongValue is drawn at weight 700; the list says 600/);
treeMutant('a kept weight taken from the step where it is written (Send\'s mainnet badge text, the shared banner badge\'s, 700 from body, which has none)', BADGE_LOOKS,
  "  bannerText: { fontSize: typeScale.body.fontSize, fontWeight: '700' },", '  bannerText: { fontSize: typeScale.body.fontSize, fontWeight: typeScale.body.fontWeight },',
  (q) => placeProblems(q, LIST), /network-badge-looks\.ts:\d+ styles\.bannerText: weight is token; the list says kept/);
treeMutant('…the same, seen as drawn at another weight (none)', BADGE_LOOKS,
  "  bannerText: { fontSize: typeScale.body.fontSize, fontWeight: '700' },", '  bannerText: { fontSize: typeScale.body.fontSize, fontWeight: typeScale.body.fontWeight },',
  (q) => drawnProblems(q, scale, LIST), /network-badge-looks\.ts styles\.bannerText is drawn at weight undefined; the list says 700/);
treeMutant('a text field at another step (Send\'s input at callout)', SEND,
  '    paddingHorizontal: 14,\n    fontSize: typeScale.body.fontSize,\n  },', '    paddingHorizontal: 14,\n    fontSize: typeScale.callout.fontSize,\n  },',
  (q) => placeProblems(q, LIST), /SendScreen\.tsx:\d+ styles\.input names callout; the list says body/);
treeMutant('a text field given a smaller style through its const (Send\'s recipient and amount given the hint style)', SEND,
  'const inputStyle = [\n    styles.input,', 'const inputStyle = [\n    styles.hint,',
  (q) => inputProblems(q, LIST, scale), /SendScreen\.tsx styles\.hint is given to <TextInput style> at src\/screens\/SendScreen\.tsx:\d+ and is drawn at 13 \(footnote\), not at the body step/);
treeMutant('a new literal on an element (Send\'s success title given fontSize 26 inline)', SEND,
  '<Text accessibilityRole="header" style={[styles.successTitle, { color: theme.success }]}><T>Sent ✓</T></Text>',
  '<Text accessibilityRole="header" style={[styles.successTitle, { color: theme.success, fontSize: 26 }]}><T>Sent ✓</T></Text>',
  (q) => literalProblems(q, scale), /SendScreen\.tsx:\d+ \(SendScreen: inline style \d+\): fontSize written as 26\b/);

// The stylesheet of Settings (its sections draw no size of their own).
const SETTINGS = 'src/screens/settings/styles.ts';
treeMutant('a number written again in the Settings stylesheet (its hint 13)', SETTINGS,
  '  hint: {\n    fontSize: typeScale.footnote.fontSize,', '  hint: {\n    fontSize: 13,', (q) => literalProblems(q, scale), /settings\/styles\.ts:\d+ \(styles\.hint\): fontSize written as 13$/);
treeMutant('a number written again, seen by the shared scan (Settings\' about line 12)', SETTINGS,
  '  about: {\n    fontSize: typeScale.caption.fontSize,', '  about: {\n    fontSize: 12,', scanProblems, /settings\/styles\.ts:\d+ \(about\): fontSize 12$/);
treeMutant('a place at another step (Settings\' section title at title2)', SETTINGS,
  '  sectionTitle: {\n    fontSize: typeScale.title3.fontSize,', '  sectionTitle: {\n    fontSize: typeScale.title2.fontSize,',
  (q) => placeProblems(q, LIST), /settings\/styles\.ts:\d+ styles\.sectionTitle names title2; the list says title3/);
treeMutant('a kept weight taken from the step where it is written (Settings\' endpoint label 600 from body, which has none)', SETTINGS,
  "  endpointLabel: {\n    fontSize: typeScale.body.fontSize,\n    fontWeight: '600',", '  endpointLabel: {\n    fontSize: typeScale.body.fontSize,\n    fontWeight: typeScale.body.fontWeight,',
  (q) => placeProblems(q, LIST), /settings\/styles\.ts:\d+ styles\.endpointLabel: weight is token; the list says kept/);
treeMutant('a text field at another step (Settings\' text fields back at callout)', SETTINGS,
  '    paddingHorizontal: 12,\n    fontSize: typeScale.body.fontSize,', '    paddingHorizontal: 12,\n    fontSize: typeScale.callout.fontSize,',
  (q) => placeProblems(q, LIST), /settings\/styles\.ts:\d+ styles\.endpointInput names callout; the list says body/);
treeMutant('a text field given a smaller style (a custom network\'s field given the Settings hint style)', 'src/screens/settings/CustomNetworksSection.tsx',
  'style={[styles.endpointInput, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background }]}', 'style={[styles.hint, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.background }]}',
  (q) => inputProblems(q, LIST, scale), /settings\/styles\.ts styles\.hint is given to <TextInput style> at src\/screens\/settings\/CustomNetworksSection\.tsx:\d+ and is drawn at 13 \(footnote\), not at the body step/);
treeMutant('the text fields\' style also given to a Text (a custom network field\'s label)', 'src/screens/settings/CustomNetworksSection.tsx',
  'style={[styles.aaFieldLabel, { color: theme.textMuted }]}>{localize(label)}</Text>', 'style={[styles.endpointInput, styles.aaFieldLabel, { color: theme.textMuted }]}>{localize(label)}</Text>',
  (q) => inputProblems(q, LIST, scale), /settings\/styles\.ts styles\.endpointInput names the row "input" but is also given to <Text style> at src\/screens\/settings\/CustomNetworksSection\.tsx:\d+/);
treeMutant('a new style of the Settings stylesheet that sets a size and is not in the list', SETTINGS,
  '  section: {\n    gap: 12,\n  },', '  section: {\n    gap: 12,\n  },\n  extra: { fontSize: typeScale.body.fontSize },',
  (q) => placeProblems(q, LIST), /settings\/styles\.ts:\d+ styles\.extra sets a font size and is not in the list/);

// Rule 6: the styles that set no font size.
const BRIDGE_VIEWS = 'src/screens/BridgeViews.tsx';
const HANDLE_VIEWS = 'src/screens/HandleViews.tsx';
const styleRule = (q) => styleRecordProblems(q, STYLE_RECORD);
treeMutant('a style that sets no font size changed (Bridge\'s radio drawn 24 wide instead of 20)', BRIDGE_VIEWS,
  "  radioOuter: { width: 20, height: 20,", "  radioOuter: { width: 24, height: 20,", styleRule,
  /BridgeViews\.tsx:\d+ styles\.radioOuter: its properties are \{"width":"24","height":"20",.*\}; the style record says \{"width":"20","height":"20",/);
treeMutant('a style that sets no font size changed in the other stylesheet of a file (Handle\'s name block with a gap of 12)', HANDLE_VIEWS,
  '  nameBlock: { gap: 8 },', '  nameBlock: { gap: 12 },', styleRule,
  /HandleViews\.tsx:\d+ handleStyles\.nameBlock: its properties are \{"gap":"12"\}; the style record says \{"gap":"8"\}$/);
treeMutant('a property added to a style that sets no font size (Bridge\'s inner radio given a margin)', BRIDGE_VIEWS,
  '  radioInner: { width: 10, height: 10, borderRadius: 5 },', '  radioInner: { width: 10, height: 10, borderRadius: 5, marginTop: 1 },', styleRule,
  /BridgeViews\.tsx:\d+ styles\.radioInner: its properties are \{"width":"10","height":"10","borderRadius":"5","marginTop":"1"\}/);
treeMutant('a new style that sets no font size and is not in the style record', HANDLE_VIEWS,
  '  lines: { gap: 8 },', '  lines: { gap: 8 },\n  extraRow: { gap: 4 },', styleRule,
  /HandleViews\.tsx:\d+ styles\.extraRow sets no font size and is not in the style record; its properties are \{"gap":"4"\}$/);
treeMutant('a style of the record taken away (Bridge\'s radio body)', BRIDGE_VIEWS,
  '  radioBody: { gap: 8 },\n', '', styleRule,
  /^src\/screens\/BridgeViews\.tsx styles\.radioBody is in the style record and is not a style without a font size in its file$/);
treeMutant('an entry of a stylesheet that is not a named object (Handle\'s card layout handed in whole)', HANDLE_VIEWS,
  '  lines: { gap: 8 },', '  lines: { gap: 8 },\n  card: handleCard,', styleRule,
  /HandleViews\.tsx:\d+ \(styles\): the entry card: handleCard is not a named style written as an object/);
{
  const recordMutant = (label, expected, change) => {
    const copy = JSON.parse(JSON.stringify(STYLE_RECORD));
    if (change(copy) === false) {
      check(`…mutant caught: ${label}`, false, 'the mutant could not be built: its style is not in the record');
      return;
    }
    const found = guarded(() => styleRecordProblems(appSource, copy));
    check(`…mutant caught: ${label}`, found.some((m) => expected.test(m)), `expected ${expected}; found ${json(found)}`);
  };
  recordMutant('the style record holding a file that is not finished', /the style record holds src\/screens\/NotFinished\.tsx, which is not a finished file/, (c) => {
    c.styles['src/screens/NotFinished.tsx'] = { 'styles.row': { gap: '8' } };
  });
  recordMutant('a style left out of the style record (Bridge\'s radio head)', /BridgeViews\.tsx:\d+ styles\.radioHead sets no font size and is not in the style record/, (c) => {
    if (!c.styles[BRIDGE_VIEWS]?.['styles.radioHead']) return false;
    delete c.styles[BRIDGE_VIEWS]['styles.radioHead'];
  });
}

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
  await scaleMutant('the footnote step made larger (13 to 14)', /detail-row-looks\.ts styles\.monoValue is drawn at 14 \(typeScale\.footnote\); the list says 13/, '  footnote: { fontSize: 13 },', '  footnote: { fontSize: 14 },');
  await scaleMutant('the headline step made larger (16 to 17), which moves the card titles', /StakingViews\.tsx styles\.cardTitle is drawn at 17 \(typeScale\.headline\); the list says 16/, '  headline: { fontSize: 16, fontWeight: fontWeight.bold },', '  headline: { fontSize: 17, fontWeight: fontWeight.bold },');
  await scaleMutant('the tag step made smaller (11 to 10), which moves Cold sign\'s tag', /ColdSignViews\.tsx styles\.tag is drawn at 10 \(typeScale\.tag\); the list says 11/, '  tag: { fontSize: 11, fontWeight: fontWeight.bold },', '  tag: { fontSize: 10, fontWeight: fontWeight.bold },');
  await scaleMutant('the body step made larger (15 to 16), which moves the inputs', /RecoveryViews\.tsx styles\.input is drawn at 16 \(typeScale\.body\); the list says 15/, '  body: { fontSize: 15 },', '  body: { fontSize: 16 },');
  await scaleMutant('the callout step made smaller (14 to 13), which moves the spending warning', /SpendingPolicyViews\.tsx styles\.warning is drawn at 13 \(typeScale\.callout\); the list says 14/, '  callout: { fontSize: 14 },', '  callout: { fontSize: 13 },');
  await scaleMutant('the caption step made smaller (12 to 11), which moves the deposit note\'s label', /AaDepositNote\.tsx styles\.label is drawn at 11 \(typeScale\.caption\); the list says 12/, '  caption: { fontSize: 12 },', '  caption: { fontSize: 11 },');
  await scaleMutant('the title1 step made smaller (24 to 22), which moves Approvals\' success title', /ApprovalsScreen\.tsx styles\.successTitle is drawn at 22 \(typeScale\.title1\); the list says 24/, '  title1: { fontSize: 24, fontWeight: fontWeight.bold },', '  title1: { fontSize: 22, fontWeight: fontWeight.bold },');
  await scaleMutant('the title3 step made smaller (18 to 17), which moves the Sessions title', /SessionsScreen\.tsx styles\.title is drawn at 17 \(typeScale\.title3\); the list says 18/, '  title3: { fontSize: 18, fontWeight: fontWeight.bold },', '  title3: { fontSize: 17, fontWeight: fontWeight.bold },');
  await scaleMutant('the tag step made smaller (11 to 10), which moves Activity\'s status chips', /ActivityScreen\.tsx styles\.chipText is drawn at 10 \(typeScale\.tag\); the list says 11/, '  tag: { fontSize: 11, fontWeight: fontWeight.bold },', '  tag: { fontSize: 10, fontWeight: fontWeight.bold },');
  await scaleMutant('the display step made smaller (32 to 30), which moves Activity\'s unavailable mark', /ActivityScreen\.tsx styles\.unavailableMark is drawn at 30 \(typeScale\.display\); the list says 32/, '  display: { fontSize: 32, fontWeight: fontWeight.bold },', '  display: { fontSize: 30, fontWeight: fontWeight.bold },');
  await scaleMutant('the title2 step made larger (20 to 22), which moves the connected app approval sheet\'s title', /wc-approval-sheet\/styles\.ts styles\.modalTitle is drawn at 22 \(typeScale\.title2\); the list says 20/, '  title2: { fontSize: 20, fontWeight: fontWeight.bold },', '  title2: { fontSize: 22, fontWeight: fontWeight.bold },');
  await scaleMutant('the body step made larger (15 to 16), which moves the recovery phrase box', /ImportScreen\.tsx styles\.input is drawn at 16 \(typeScale\.body\); the list says 15/, '  body: { fontSize: 15 },', '  body: { fontSize: 16 },');
  await scaleMutant('the title3 step made smaller (18 to 17), which moves Spending limits\' section titles', /SpendingLimitsScreen\.tsx styles\.sectionTitle is drawn at 17 \(typeScale\.title3\); the list says 18/, '  title3: { fontSize: 18, fontWeight: fontWeight.bold },', '  title3: { fontSize: 17, fontWeight: fontWeight.bold },');
  await scaleMutant('the tag step made smaller (11 to 10), which moves Home\'s token badge', /HomeScreen\.tsx styles\.tokenBadgeText is drawn at 10 \(typeScale\.tag\); the list says 11/, '  tag: { fontSize: 11, fontWeight: fontWeight.bold },', '  tag: { fontSize: 10, fontWeight: fontWeight.bold },');
  await scaleMutant('the caption step made smaller (12 to 11), which moves Home\'s stale-price note', /HomeScreen\.tsx styles\.fiatStale is drawn at 11 \(typeScale\.caption\); the list says 12/, '  caption: { fontSize: 12 },', '  caption: { fontSize: 11 },');
  await scaleMutant('the bodyStrong step drawn bold (600 to 700), which moves Home\'s balances', /HomeScreen\.tsx styles\.balance is drawn at weight 700; the list says 600/, '  bodyStrong: { fontSize: 16, fontWeight: fontWeight.semibold },', '  bodyStrong: { fontSize: 16, fontWeight: fontWeight.bold },');
  await scaleMutant('the tag step made smaller (11 to 10), which moves Send\'s smart-account tag', /SendScreen\.tsx styles\.aaTagText is drawn at 10 \(typeScale\.tag\); the list says 11/, '  tag: { fontSize: 11, fontWeight: fontWeight.bold },', '  tag: { fontSize: 10, fontWeight: fontWeight.bold },');
  await scaleMutant('the title1 step made smaller (24 to 22), which moves Send\'s success title', /SendScreen\.tsx styles\.successTitle is drawn at 22 \(typeScale\.title1\); the list says 24/, '  title1: { fontSize: 24, fontWeight: fontWeight.bold },', '  title1: { fontSize: 22, fontWeight: fontWeight.bold },');
  await scaleMutant('the body step made larger (15 to 16), which moves Send\'s recipient and amount fields', /SendScreen\.tsx styles\.input is drawn at 16 \(typeScale\.body\); the list says 15/, '  body: { fontSize: 15 },', '  body: { fontSize: 16 },');
  await scaleMutant('the body step made larger (15 to 16), which moves Settings\' text fields', /settings\/styles\.ts styles\.endpointInput is drawn at 16 \(typeScale\.body\); the list says 15/, '  body: { fontSize: 15 },', '  body: { fontSize: 16 },');
  await scaleMutant('the title3 step made larger (18 to 20), which moves Settings\' section titles', /settings\/styles\.ts styles\.sectionTitle is drawn at 20 \(typeScale\.title3\); the list says 18/, '  title3: { fontSize: 18, fontWeight: fontWeight.bold },', '  title3: { fontSize: 20, fontWeight: fontWeight.bold },');
  await scaleMutant('the bodyStrong step drawn bold (600 to 700)', /styles\.summary is drawn at weight 700; the list says 600/, '  bodyStrong: { fontSize: 16, fontWeight: fontWeight.semibold },', '  bodyStrong: { fontSize: 16, fontWeight: fontWeight.bold },');
}

// The list changed: each must break rule 4.
{
  const listMutant = (label, expected, change, rule = (copy) => listProblems(copy, scale)) => {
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
    const found = guarded(() => rule(copy));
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
  listMutant('a weight changed in the list (the shared strong row\'s label drawn semibold)', /weight undefined became 600/, (c) => {
    const p = at(c, ROW_LOOKS, 'styles.strongLabel');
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
  listMutant('the paste box\'s move with its row taken away', /RecoveryViews\.tsx styles\.input: moved from 14 to 15 without a row of the table/, (c) => {
    const p = at(c, RECOVERY, 'styles.input');
    if (!p) return false;
    delete p.row;
  });
  listMutant('the input row on a size it does not move (the note field\'s hint 13 recorded as moved to body 15)', /TransactionNoteField\.tsx styles\.hint: the row "input" does not move 13/, (c) => {
    const p = at(c, NOTE, 'styles.hint');
    if (!p) return false;
    p.row = 'input';
    p.step = 'body';
    p.now.fontSize = 15;
  });
  listMutant('the input row named on a style given to no TextInput (the paste box\'s label hint)', /RecoveryViews\.tsx styles\.hint names the row "input" but is given to no TextInput's style/, (c) => {
    const p = at(c, RECOVERY, 'styles.hint');
    if (!p) return false;
    p.row = 'input';
  }, (copy) => inputProblems(appSource, copy, scale));
  listMutant('an input recorded at the callout step (the note field at 14)', /TransactionNoteField\.tsx styles\.input is given to <TextInput style> through <TextField look=\{FIELD_LOOK\}> at .* and is drawn at 14 \(callout\), not at the body step/, (c) => {
    const p = at(c, NOTE, 'styles.input');
    if (!p) return false;
    p.step = 'callout';
    p.before.fontSize = 14;
    p.now.fontSize = 14;
  }, (copy) => inputProblems(appSource, copy, scale));
  listMutant('Approvals\' success title\'s move with its row taken away', /ApprovalsScreen\.tsx styles\.successTitle: moved from 22 to 24 without a row of the table/, (c) => {
    const p = at(c, APPROVALS, 'styles.successTitle');
    if (!p) return false;
    delete p.row;
  });
  listMutant('Upgrade\'s success title moved under the section-title row', /UpgradeAccountScreen\.tsx styles\.successTitle: the row "section title" does not move 22/, (c) => {
    const p = at(c, 'src/screens/UpgradeAccountScreen.tsx', 'styles.successTitle');
    if (!p) return false;
    p.row = 'section title';
  });
  listMutant('Swap\'s step title recorded as moved from 17 to title2 20 (3 dp)', /SwapScreen\.tsx styles\.stepTitle: moved by 3 dp, more than 2/, (c) => {
    const p = at(c, SWAP, 'styles.stepTitle');
    if (!p) return false;
    p.step = 'title2';
    p.now.fontSize = 20;
  });
  listMutant('the departing modal-title row taken for another place (NFTs\' group title)', /NftsScreen\.tsx styles\.groupTitle: the row "modal title at 17" moves only src\/screens\/ActivityScreen\.tsx styles\.modalTitle \(not the table's row/, (c) => {
    const p = at(c, 'src/screens/NftsScreen.tsx', 'styles.groupTitle');
    if (!p) return false;
    p.row = 'modal title at 17';
  });
  listMutant('Activity\'s modal title recorded at the table\'s title2 (20), 3 dp', /ActivityScreen\.tsx styles\.modalTitle: moved by 3 dp, more than 2/, (c) => {
    const p = at(c, ACTIVITY, 'styles.modalTitle');
    if (!p) return false;
    p.step = 'title2';
    p.now.fontSize = 20;
  });
  listMutant('…the same, seen as a move to another step than its row\'s', /ActivityScreen\.tsx styles\.modalTitle: the row "modal title at 17" moves to title3, not title2/, (c) => {
    const p = at(c, ACTIVITY, 'styles.modalTitle');
    if (!p) return false;
    p.step = 'title2';
    p.now.fontSize = 20;
  });
  listMutant('Activity\'s chip move with its row taken away', /ActivityScreen\.tsx styles\.chipText: moved from 10 to 11 without a row of the table/, (c) => {
    const p = at(c, ACTIVITY, 'styles.chipText');
    if (!p) return false;
    delete p.row;
  });
  listMutant('the tag row on a size it does not move (Activity\'s row time 12 recorded as moved to tag 11)', /ActivityScreen\.tsx styles\.rowTime: the row "tag" does not move 12/, (c) => {
    const p = at(c, ACTIVITY, 'styles.rowTime');
    if (!p) return false;
    p.row = 'tag';
    p.step = 'tag';
    p.now.fontSize = 11;
  });
  listMutant('the recovery phrase box\'s move with its row taken away', /ImportScreen\.tsx styles\.input: moved from 16 to 15 without a row of the table/, (c) => {
    const p = at(c, IMPORT, 'styles.input');
    if (!p) return false;
    delete p.row;
  });
  listMutant('Spending limits\' section title moved under the row allowed for one place only', /SpendingLimitsScreen\.tsx styles\.sectionTitle: the row "modal title at 17" moves only src\/screens\/ActivityScreen\.tsx styles\.modalTitle/, (c) => {
    const p = at(c, LIMITS, 'styles.sectionTitle');
    if (!p) return false;
    p.row = 'modal title at 17';
  });
  listMutant('Browser\'s card title said to take its weight from headline, which is 700, while it is drawn at 600', /BrowserScreen\.tsx styles\.cardTitle: the weight is said to come from headline, whose weight is 700/, (c) => {
    const p = at(c, BROWSER, 'styles.cardTitle');
    if (!p) return false;
    p.weight = 'token';
  });
  listMutant('the approval sheet\'s badge text 15 (the shared banner badge\'s) recorded as moved to headline by the card-title row (it is no card title, and the move is not in SNAPPED)', /the moved places are .*SNAPPED says/, (c) => {
    const p = at(c, BADGE_LOOKS, 'styles.bannerText');
    if (!p) return false;
    p.row = 'card title';
    p.step = 'headline';
    p.now.fontSize = 16;
    p.weight = 'token';
  });
  listMutant('Home\'s chain name with its row taken away', /HomeScreen\.tsx styles\.chainName: moved from 17 to 18 without a row of the table/, (c) => {
    const p = at(c, HOME, 'styles.chainName');
    if (!p) return false;
    delete p.row;
  });
  listMutant('the chain-name row used outside its only list (NFTs\' group title)', /NftsScreen\.tsx styles\.groupTitle: the row "Home chain name" moves only src\/screens\/HomeScreen\.tsx styles\.chainName/, (c) => {
    const p = at(c, 'src/screens/NftsScreen.tsx', 'styles.groupTitle');
    if (!p) return false;
    p.row = 'Home chain name';
  });
  listMutant('the stale-price note with its row taken away: no row, and a step nearer than 12 to 10', /HomeScreen\.tsx styles\.fiatStale: moved from 10 to 12 without a row of the table/, (c) => {
    const p = at(c, HOME, 'styles.fiatStale');
    if (!p) return false;
    delete p.row;
  });
  listMutant('…the same, seen as the nearest step no longer waived', /HomeScreen\.tsx styles\.fiatStale: a step nearer than 12 to 10 exists/, (c) => {
    const p = at(c, HOME, 'styles.fiatStale');
    if (!p) return false;
    delete p.row;
  });
  listMutant('the stale-price row used outside its only list (Activity\'s chip 10 recorded at caption 12)', /ActivityScreen\.tsx styles\.chipText: the row "stale-price note" moves only src\/screens\/HomeScreen\.tsx styles\.fiatStale/, (c) => {
    const p = at(c, ACTIVITY, 'styles.chipText');
    if (!p) return false;
    p.row = 'stale-price note';
    p.step = 'caption';
    p.now.fontSize = 12;
    p.weight = 'kept';
  });
  listMutant('…the same, the nearest step not waived for a place outside the only list', /ActivityScreen\.tsx styles\.chipText: a step nearer than 12 to 10 exists/, (c) => {
    const p = at(c, ACTIVITY, 'styles.chipText');
    if (!p) return false;
    p.row = 'stale-price note';
    p.step = 'caption';
    p.now.fontSize = 12;
    p.weight = 'kept';
  });
  listMutant('Send\'s smart-account tag with its row taken away', /SendScreen\.tsx styles\.aaTagText: moved from 10 to 11 without a row of the table/, (c) => {
    const p = at(c, SEND, 'styles.aaTagText');
    if (!p) return false;
    delete p.row;
  });
  listMutant('Send\'s success title moved under the section-title row', /SendScreen\.tsx styles\.successTitle: the row "section title" does not move 26/, (c) => {
    const p = at(c, SEND, 'styles.successTitle');
    if (!p) return false;
    p.row = 'section title';
  });
  listMutant('Send\'s smart-account tag recorded at caption 12 under the row allowed for Home\'s stale-price note only', /SendScreen\.tsx styles\.aaTagText: the row "stale-price note" moves only src\/screens\/HomeScreen\.tsx styles\.fiatStale/, (c) => {
    const p = at(c, SEND, 'styles.aaTagText');
    if (!p) return false;
    p.row = 'stale-price note';
    p.step = 'caption';
    p.now.fontSize = 12;
    p.weight = 'kept';
  });
  listMutant('Send\'s input recorded at the callout step (14)', /SendScreen\.tsx styles\.input is given to <TextInput style> at .* and is drawn at 14 \(callout\), not at the body step/, (c) => {
    const p = at(c, SEND, 'styles.input');
    if (!p) return false;
    p.step = 'callout';
    p.before.fontSize = 14;
    p.now.fontSize = 14;
  }, (copy) => inputProblems(appSource, copy, scale));
  listMutant('Settings\' text fields with their row taken away', /settings\/styles\.ts styles\.endpointInput: moved from 14 to 15 without a row of the table/, (c) => {
    const p = at(c, SETTINGS, 'styles.endpointInput');
    if (!p) return false;
    delete p.row;
  });
  listMutant('Settings\' section title recorded as moved from 17 (it was 18), a move not in SNAPPED', /the moved places are .*SNAPPED says/, (c) => {
    const p = at(c, SETTINGS, 'styles.sectionTitle');
    if (!p) return false;
    p.before.fontSize = 17;
    p.row = 'section title';
  });
  listMutant('Home\'s token badge with its row taken away', /HomeScreen\.tsx styles\.tokenBadgeText: moved from 10 to 11 without a row of the table/, (c) => {
    const p = at(c, HOME, 'styles.tokenBadgeText');
    if (!p) return false;
    delete p.row;
  });
}

console.log('');
console.log(`check-type-scale: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
