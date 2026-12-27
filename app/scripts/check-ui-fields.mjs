// Entirely OFFLINE: the shared text field (app/src/ui/TextField.tsx) and the
// looks the screens give it, and every text input of the app, held to a
// record of what each drew before the piece existed.
//
// Before the piece, every screen drew its text fields itself: a label (a Text
// spreading `<field>.label`, the nativeID the input is "labelled by") and,
// right after it, React Native's TextInput spreading `<field>.input`, styled
// with the screen's own input style and the theme's text, control-border and
// fill colours. Nothing a user sees, hears from a screen reader or can do is
// meant to change where a screen now draws the TextField piece instead.
// Above all, every prop a screen gives its input today must reach the native
// input unchanged, and the piece must add none: a text input may be where an
// address, an amount or a pasted record is typed, and its keyboard, autofill,
// spelling and clipboard settings are the screen's choice.
//
// Node cannot render a screen, so this suite reads each place with
// ui-pieces-eval.mjs (see its header): the place's elements are taken from the
// file with the code they need and drawn, React Native replaced by stand-ins.
//
//   1. The places. Every TextInput element of src (outside src/ui), with the
//      label drawn right before it when that label spreads the `.label` of
//      the field whose `.input` the TextInput spreads, and every TextField
//      element, file by file in source order. For each: the function it sits
//      in; the props that reach the native input, as source text (for a
//      TextField: its attributes but its look, theme and field, and the
//      field's `.input`); its label's props as source text (the field's
//      `.label` for a TextField) and a hash of the label's children; and what
//      the place draws in English and in Spanish, with the names around it
//      (the field's state, the screen's handlers) drawn as stand-ins that
//      show which name each prop reads (`symbolic` in the helper), the local
//      consts it uses (an input style, a field label) evaluated, the theme's
//      colours by name, and the field-label hook replaced by its callback.
//      The tree must match the record place by place.
//   2. The piece itself, compiled the same way, against rules of its own:
//      every prop given reaches the input as given, no prop is added when
//      only a value and a handler are given, the label and the input take the
//      field's two halves, the look's styles and the theme's colours, and the
//      label's children are drawn as given. Each rule is shown by planted
//      mutants of the piece: one per prop that a screen passes today (the
//      prop dropped on its way), one per prop that changes what the keyboard,
//      the autofill service or the clipboard does (a default added), and one
//      per part of the drawing. Its source is also held to holding no state
//      and reading nothing typed.
//   3. Mutants of the shared looks and of the screens, each caught against
//      the record; the helper's two additions (`fragment`, `symbolic`), with
//      mutants of a copy of it; and the record's commands, each kind of
//      difference refused without its flag, refused with every other flag,
//      and written with it.
//
// A mutant that cannot be built is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-ui-fields.mjs
//
// The record (fixtures/ui-fields-before.json) was taken from the tree before
// the piece existed with
//
//   node scripts/check-ui-fields.mjs --record
//
// which refuses a tree that has the piece. Since then it holds the places as
// last reviewed. A change to a place is accepted by bringing the record up to
// date from the current tree:
//
//   node scripts/check-ui-fields.mjs --update-record
//
// which prints every difference from the record, one line per place and kind
// of difference. Alone it writes the record only when the children of a
// label are all that differ. Every other kind needs a flag of its own:
//
//   --accept-attribute-changes    a prop that reaches the input, or a prop of
//                                 the label, as source text
//   --accept-element-changes      the function a place sits in
//   --accept-rendering-changes    what a place draws
//   --accept-places-added-or-gone a place added or gone
//
// A place that cannot be drawn is never written. A flag that is not one of
// these is refused (exit 1) before anything is read. The suite's own checks of
// the command point it at a copy of the record through the environment
// variable CHECK_UI_FIELDS_RECORD_FILE.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { APP_ROOT, appSource } from './source-query.mjs';
import { I18N, RN, THEME, createEvaluator, draw, hashOf, inLanguage, named, symbolic } from './ui-pieces-eval.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'ui-fields-before.json');
const RECORD_FILE_ENV = 'CHECK_UI_FIELDS_RECORD_FILE';
const DIR = join(HERE, `.mutants-ui-fields-${process.pid}`);
process.on('exit', () => rmSync(DIR, { recursive: true, force: true }));
const json = (v) => JSON.stringify(v);
let scratch = 0;
/** A fresh evaluator over the tree `q`, compiling into a folder of its own. */
const evaluatorOf = (q) => createEvaluator(q, join(DIR, `e${(scratch += 1)}`));

const PIECE = 'src/ui/TextField.tsx#TextField';
/** The piece's files: a tree that has one is not recorded. */
const PIECE_FILES = ['src/ui/TextField.tsx'];
const LANGUAGES = ['en', 'es'];
/** The TextField's own props, which do not reach the input as they are. */
const PIECE_PROPS = ['look', 'theme', 'field'];

// ---------------------------------------------------------------------------
// Reading a tree
// ---------------------------------------------------------------------------

const openingOf = (n) => (ts.isJsxElement(n) ? n.openingElement : n);
const isJsx = (n) => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n);
const sortedObject = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** The names of the functions around a node, outermost first, joined by '/'. */
function withinOf(node) {
  const names = [];
  for (let p = node.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) names.unshift(p.name.getText());
    else if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
      let d = p.parent;
      while (d && ts.isCallExpression(d)) d = d.parent;
      if (d && ts.isVariableDeclaration(d) && ts.isIdentifier(d.name)) names.unshift(d.name.text);
    }
  }
  return names.join('/');
}

/** '<file>#<name>' of the component a tag names in `rel`: a top-level function of the file, or what it imports. */
function componentOf(q, rel, tagName) {
  if (!ts.isIdentifier(tagName)) return null;
  const name = tagName.text;
  for (const st of q.parse(rel).statements) {
    if (ts.isFunctionDeclaration(st) && st.name?.text === name) return `${rel}#${name}`;
  }
  const imp = q.imports(rel).find((i) => i.local === name && !i.typeOnly);
  if (!imp) return null;
  if (!imp.module.startsWith('.')) return `${imp.module}#${imp.imported}`;
  const target = q.resolveModule(rel, imp.module);
  return target === null ? null : `${target}#${imp.imported}`;
}

/** The attributes of an opening element: { attributes: name -> source text, spreads: [text] }. */
function attributesOf(q, opening) {
  const attributes = {};
  const spreads = [];
  for (const a of opening.attributes.properties) {
    if (ts.isJsxSpreadAttribute(a)) {
      spreads.push(q.normalized(a.expression));
      continue;
    }
    const init = a.initializer;
    const name = a.name.getText();
    if (!init) attributes[name] = 'true';
    else if (ts.isStringLiteral(init)) attributes[name] = json(init.text);
    else if (ts.isJsxExpression(init)) attributes[name] = init.expression ? `{${q.normalized(init.expression)}}` : '{}';
    else attributes[name] = q.normalized(init);
  }
  return { attributes, spreads };
}

/** The children of an element as the length and SHA-256 of their source text (white space collapsed); '' when it has none. */
function childrenOf(element) {
  if (!ts.isJsxElement(element)) return '';
  const sf = element.getSourceFile();
  const text = sf.text.slice(element.openingElement.getEnd(), element.closingElement.getStart()).replace(/\s+/g, ' ').trim();
  return text === '' ? '' : `${text.length} chars, sha256 ${createHash('sha256').update(text).digest('hex')}`;
}

/** The JSX children of an element or fragment that count as siblings: no white space, no empty or comment-only expression. */
const siblingsIn = (parent) => parent.children.filter((c) => !(ts.isJsxText(c) && c.text.trim() === '') && !(ts.isJsxExpression(c) && !c.expression));

/**
 * The label of a TextInput: the sibling right before it, when that is a Text
 * spreading `<x>.label` and the input spreads `<x>.input`; or null.
 */
function labelOf(q, input) {
  const parent = input.parent;
  if (!parent || !(ts.isJsxElement(parent) || ts.isJsxFragment(parent))) return null;
  const kids = siblingsIn(parent);
  const prev = kids[kids.indexOf(input) - 1];
  if (!prev || !isJsx(prev) || openingOf(prev).tagName.getText() !== 'Text') return null;
  const inputSpreads = attributesOf(q, openingOf(input)).spreads;
  const labelSpreads = attributesOf(q, openingOf(prev)).spreads;
  return labelSpreads.some((s) => s.endsWith('.label') && inputSpreads.includes(`${s.slice(0, -'.label'.length)}.input`)) ? prev : null;
}

/** The files read: every source file under src except the pieces' own folder (or only the files of `only`, a Set, when given). */
const placeFiles = (q, only = null) => q.scanTree('src').filter((rel) => !rel.startsWith('src/ui/') && (only === null || only.has(rel)));

/**
 * The places of a tree, file by file in source order: { rel: [place] }, each
 * { nodes (what is drawn), within, uses, input: { attributes, spreads },
 * label: { attributes, spreads, children } | null }.
 */
function placesOf(q, only = null) {
  const out = {};
  for (const rel of placeFiles(q, only)) {
    const visit = (n) => {
      if (isJsx(n)) {
        const opening = openingOf(n);
        const tag = opening.tagName.getText();
        const component = componentOf(q, rel, opening.tagName);
        if (component === PIECE) {
          const { attributes, spreads } = attributesOf(q, opening);
          const field = (attributes.field ?? '{(no field)}').slice(1, -1);
          const input = Object.fromEntries(Object.entries(attributes).filter(([k]) => !PIECE_PROPS.includes(k)));
          (out[rel] ??= []).push({
            nodes: [n], within: withinOf(n), uses: PIECE,
            input: { attributes: sortedObject(input), spreads: [`${field}.input`, ...spreads] },
            label: { attributes: {}, spreads: [`${field}.label`], children: childrenOf(n) },
          });
        } else if (tag === 'TextInput') {
          const { attributes, spreads } = attributesOf(q, opening);
          const label = labelOf(q, n);
          const labelProps = label === null ? null : attributesOf(q, openingOf(label));
          const withoutStyle = (o) => sortedObject(Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'style')));
          (out[rel] ??= []).push({
            nodes: label === null ? [n] : [label, n], within: withinOf(n), uses: component ?? 'TextInput',
            input: { attributes: withoutStyle(attributes), spreads },
            label: labelProps === null ? null : { attributes: withoutStyle(labelProps.attributes), spreads: labelProps.spreads, children: childrenOf(label) },
          });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(q.parse(rel));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Drawing a place
// ---------------------------------------------------------------------------

/** True when an expression calls a React hook (a function whose name starts with "use" and a capital). */
function callsHook(node) {
  let found = false;
  const visit = (n) => {
    if (found) return;
    if (ts.isCallExpression(n)) {
      const callee = n.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
      if (/^use[A-Z]/.test(name)) found = true;
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

/**
 * The local consts a place needs, from the function bodies around it (the
 * nearest declaration of a name first): each `const` statement before the
 * place that declares plain names, whose value calls no hook, and that the
 * place names (or that such a const names, and so on), in source order. A
 * const whose value calls a hook stays a name of the environment; the names
 * whose value is useFieldLabels() are returned in `fieldLabels`.
 */
function localsOf(ev, rel, nodes) {
  const candidates = new Map();
  for (let child = nodes[0], p = child.parent; p; child = p, p = p.parent) {
    if (!ts.isBlock(p)) continue;
    for (const st of p.statements) {
      if (st === child || st.getStart() >= child.getStart()) break;
      if (!ts.isVariableStatement(st) || !(st.declarationList.flags & ts.NodeFlags.Const)) continue;
      if (!st.declarationList.declarations.every((d) => ts.isIdentifier(d.name) && d.initializer)) continue;
      for (const d of st.declarationList.declarations) if (!candidates.has(d.name.text)) candidates.set(d.name.text, { st, d });
    }
  }
  const fieldLabels = new Set();
  const chosen = new Set();
  const pending = [...new Set(nodes.flatMap((n) => ev.freeNames(rel, n)))];
  const seen = new Set();
  while (pending.length > 0) {
    const name = pending.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    const c = candidates.get(name);
    if (!c) continue;
    if (c.d.initializer.getText() === 'useFieldLabels()') fieldLabels.add(name);
    if (callsHook(c.d.initializer)) continue;
    if (!chosen.has(c.st)) {
      chosen.add(c.st);
      pending.push(...ev.freeNames(rel, c.st));
    }
  }
  return { locals: [...chosen].sort((a, b) => a.getStart() - b.getStart()), fieldLabels };
}

/** fieldA11y of src/ui/field-labels.tsx, taken from the tree as it is (a plain function). */
const FIELD_A11Y = await evaluatorOf(appSource).component('src/ui/field-labels.tsx', 'fieldA11y');

/**
 * The callback useFieldLabels() returns, for a drawing: the same label, hint
 * and spoken name in the active language, with a fixed id in place of React's
 * useId (src/ui/field-labels.tsx; check-devmode holds that file's text).
 */
function fieldLabelsStandIn(key, englishLabel, englishHint) {
  const language = I18N.activeLanguage();
  const label = I18N.localizeIn(language, englishLabel);
  const hint = englishHint === undefined ? undefined : I18N.localizeIn(language, englishHint);
  const nativeID = `field-:id:-${key}`;
  return { text: label, label: { nativeID }, input: FIELD_A11Y(label, { labelId: nativeID, ...(hint !== undefined ? { hint } : {}) }) };
}

/** The environment of a place: the theme, the field-label callback, and a stand-in for every other name. */
function environment(fieldLabels) {
  return new Proxy({}, {
    get(_t, name) {
      if (name === '__fallback') return (n) => symbolic(n);
      if (typeof name !== 'string') return undefined;
      if (name === 'theme') return THEME;
      if (fieldLabels.has(name)) return fieldLabelsStandIn;
      return symbolic(name);
    },
  });
}

/** One place drawn in each language: { free, cases: { lang: hash }, sample }. */
async function drawPlace(ev, rel, nodes) {
  const { locals: chosen, fieldLabels } = localsOf(ev, rel, nodes);
  // A local whose code cannot be taken apart (it reaches a package this
  // helper does not provide, such as the engine) stays a name of the
  // environment, as a value made by a hook does.
  const locals = [];
  for (const st of chosen) {
    try {
      await ev.fragment(rel, [], [st]);
      locals.push(st);
    } catch {
      // Left to the environment.
    }
  }
  const { fn, free } = await ev.fragment(rel, nodes, locals);
  const cases = {};
  let sample = null;
  for (const lang of LANGUAGES) {
    const drawing = inLanguage(lang, () => draw(fn(environment(fieldLabels))));
    cases[`lang=${lang}`] = hashOf(drawing);
    sample ??= drawing;
  }
  return { free, cases, sample };
}

/**
 * The record of a tree: { places: { rel: [place] } }, each place with its
 * function, what it uses, its props and its label as source text, and its
 * drawings; a place that cannot be drawn is kept with `problem`. `only` (a Set
 * of files) reads those files alone, for a mutant of one file.
 */
async function readTree(q, only = null) {
  const ev = evaluatorOf(q);
  const out = { places: {} };
  for (const [rel, list] of Object.entries(placesOf(q, only))) {
    out.places[rel] = [];
    for (const p of list) {
      const base = { within: p.within, uses: p.uses, input: p.input, label: p.label };
      try {
        out.places[rel].push({ ...base, ...(await drawPlace(ev, rel, p.nodes)) });
      } catch (e) {
        out.places[rel].push({ ...base, problem: String(e && e.message) });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The differences between a tree and the record
// ---------------------------------------------------------------------------

const KIND_ORDER = ['problem', 'gone', 'added', 'element', 'attributes', 'rendering', 'children'];

/** Pairs two lists in order, keeping as many equal pairs as it can (each pair 1, plus 1 when `same`). */
function pairInOrder(was, is, same) {
  const n = was.length;
  const m = is.length;
  const w = (i, j) => 1 + (same(was[i], is[j]) ? 1 : 0);
  const best = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i += 1) for (let j = 1; j <= m; j += 1) best[i][j] = Math.max(best[i - 1][j], best[i][j - 1], best[i - 1][j - 1] + w(i - 1, j - 1));
  const pairs = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && best[i][j] === best[i - 1][j - 1] + w(i - 1, j - 1)) {
      pairs.push([i - 1, j - 1]);
      i -= 1;
      j -= 1;
    } else if (i > 0 && (j === 0 || best[i][j] === best[i - 1][j])) {
      pairs.push([i - 1, null]);
      i -= 1;
    } else {
      pairs.push([null, j - 1]);
      j -= 1;
    }
  }
  return pairs.reverse();
}

/** The props of two places that differ, as text: "<part> <name> <was> -> <is>". */
function propLines(part, a, b) {
  const out = [];
  const names = [...new Set([...Object.keys(a?.attributes ?? {}), ...Object.keys(b?.attributes ?? {})])].sort();
  for (const k of names) if (a?.attributes?.[k] !== b?.attributes?.[k]) out.push(`${part} ${k} ${a?.attributes?.[k] ?? '(none)'} -> ${b?.attributes?.[k] ?? '(none)'}`);
  if (json(a?.spreads ?? []) !== json(b?.spreads ?? [])) out.push(`${part} spreads ${json(a?.spreads ?? [])} -> ${json(b?.spreads ?? [])}`);
  return out;
}

/** Every difference: [{ difference, line }], sorted by file, place and kind. */
function differencesOf(record, now) {
  const out = [];
  for (const rel of [...new Set([...Object.keys(record.places), ...Object.keys(now.places)])].sort()) {
    const was = record.places[rel] ?? [];
    const is = now.places[rel] ?? [];
    const key = (p) => json([p.within, p.input, p.label?.attributes ?? null, p.label?.spreads ?? null, p.cases]);
    for (const [i, j] of pairInOrder(was, is, (x, y) => key(x) === key(y))) {
      const a = i === null ? null : was[i];
      const b = j === null ? null : is[j];
      const site = b ?? a;
      const where = `${rel} field place ${j === null ? `(was ${i + 1})` : j + 1} (${site.uses === PIECE ? 'TextField' : site.uses} in ${site.within || 'the file'})`;
      const found = [];
      if (b?.problem) found.push(['problem', b.problem]);
      else if (a === null) found.push(['added', `input ${json(b.input)}`]);
      else if (b === null) found.push(['gone', `input ${json(a.input)}`]);
      else {
        if (a.within !== b.within) found.push(['element', `within ${json(a.within)} -> ${json(b.within)}`]);
        const props = [...propLines('input', a.input, b.input), ...(a.label === null && b.label === null ? [] : propLines('label', a.label, b.label))];
        if ((a.label === null) !== (b.label === null)) props.push(`label ${a.label === null ? '(none)' : 'present'} -> ${b.label === null ? '(none)' : 'present'}`);
        if (props.length > 0) found.push(['attributes', props.join('; ')]);
        if (json(a.cases) !== json(b.cases)) {
          const differ = Object.keys({ ...a.cases, ...b.cases }).filter((k) => a.cases?.[k] !== b.cases?.[k]);
          found.push(['rendering', `drawn differently in ${differ.join(', ')}: ${differ.map((k) => `${a.cases?.[k] ?? '(no case)'} -> ${b.cases?.[k] ?? '(no case)'}`).join(', ')}`]);
        }
        if ((a.label?.children ?? '') !== (b.label?.children ?? '')) found.push(['children', `${a.label?.children || '(none)'} -> ${b.label?.children || '(none)'}`]);
      }
      found.sort((x, y) => KIND_ORDER.indexOf(x[0]) - KIND_ORDER.indexOf(y[0]));
      for (const [difference, text] of found) out.push({ difference, line: `${where}: ${difference}: ${text}` });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The record: taking it, and bringing it up to date
// ---------------------------------------------------------------------------

const RECORD_ABOUT = 'What the text fields of the app drew, as check-ui-fields.mjs reads them: every TextInput (with the label drawn right before it when that label spreads the .label of the field whose .input the TextInput spreads) and every TextField, file by file in source order, with the function it sits in, what it uses, the props that reach the native input and the props of its label as source text, a hash of the label\'s children, the names it takes from around it, and a hash of its drawing in English and in Spanish. One sample drawing is kept for each, for reading. First taken from the tree before the shared piece existed (`--record`); brought up to date with `--update-record`, which prints every difference it accepts.';
const recordText = (tree) => `${JSON.stringify({ about: RECORD_ABOUT, ...tree }, null, 1)}\n`;
const UPDATE_FLAG = '--update-record';
const RECORD_FLAG = '--record';
const ACCEPT_FLAGS = {
  attributes: '--accept-attribute-changes',
  element: '--accept-element-changes',
  rendering: '--accept-rendering-changes',
  added: '--accept-places-added-or-gone',
  gone: '--accept-places-added-or-gone',
};
const KNOWN_FLAGS = new Set([UPDATE_FLAG, ...Object.values(ACCEPT_FLAGS)]);

function updateFlags(args) {
  return { accepted: new Set(args.filter((a) => Object.values(ACCEPT_FLAGS).includes(a))), unknown: args.filter((a) => !KNOWN_FLAGS.has(a)) };
}

/**
 * Brings the record in `file` up to date from the tree `q`; returns
 * { status: 'nothing' | 'written' | 'refused', differences }. `given` is a
 * reading of the tree already made (the suite's own checks of the command
 * pass one, so that each does not read the tree again).
 */
async function updateRecord(q, file, accepted, log, given = null) {
  const record = JSON.parse(readFileSync(file, 'utf8'));
  const now = given ?? (await readTree(q));
  const differences = differencesOf(record, now);
  if (differences.length === 0) {
    log('check-ui-fields: nothing differs from the record; nothing written.');
    return { status: 'nothing', differences };
  }
  log(`check-ui-fields: ${differences.length} difference(s) from the record:`);
  for (const d of differences) log(`  ${d.line}`);
  const problems = differences.filter((d) => d.difference === 'problem');
  const missing = [...new Set(differences.filter((d) => ACCEPT_FLAGS[d.difference] !== undefined).map((d) => ACCEPT_FLAGS[d.difference]))].filter((f) => !accepted.has(f)).sort();
  if (problems.length > 0 || missing.length > 0) {
    if (problems.length > 0) log(`refused: ${problems.length} place(s) could not be drawn (see "problem" above); no flag accepts that.`);
    if (missing.length > 0) log(`refused: differences other than children need ${missing.join(' and ')}; nothing written.`);
    return { status: 'refused', differences };
  }
  writeFileSync(file, recordText(now));
  log(`written: ${file}`);
  return { status: 'written', differences };
}

/** The update as the command line runs it: 1 for an unknown flag or a refusal, 0 when written or nothing differs. */
async function runUpdateCommand(args, q, file, log) {
  const { accepted, unknown } = updateFlags(args);
  if (unknown.length > 0) {
    log(`check-ui-fields: unknown flag(s) ${unknown.join(', ')}; the flags are ${[...KNOWN_FLAGS].join(', ')}. Nothing written.`);
    return 1;
  }
  const { status } = await updateRecord(q, file, accepted, log);
  return status === 'refused' ? 1 : 0;
}

const count = (o) => Object.values(o).flat().length;

if (process.argv.includes(RECORD_FLAG)) {
  const present = PIECE_FILES.filter((rel) => existsSync(join(APP_ROOT, rel)));
  if (present.length > 0) {
    console.log(`check-ui-fields: --record reads a tree before the shared piece, and this one has ${present.join(', ')}; use --update-record. Nothing written.`);
    process.exit(1);
  }
  const tree = await readTree(appSource);
  const problems = Object.entries(tree.places).flatMap(([rel, list]) => list.filter((p) => p.problem).map((p) => `${rel} ${p.within}: ${p.problem}`));
  if (problems.length > 0) {
    console.log(`check-ui-fields: ${problems.length} place(s) could not be drawn; nothing written:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  writeFileSync(FIXTURE_FILE, recordText(tree));
  console.log(`check-ui-fields: recorded ${count(tree.places)} field places in ${Object.keys(tree.places).length} files into ${FIXTURE_FILE}`);
  process.exit(0);
}

if (process.argv.includes(UPDATE_FLAG)) {
  process.exit(await runUpdateCommand(process.argv.slice(2), appSource, process.env[RECORD_FILE_ENV] || FIXTURE_FILE, (line) => console.log(line)));
}

// ---------------------------------------------------------------------------
// 1. The tree against the record
// ---------------------------------------------------------------------------

const FIXTURE_TEXT = readFileSync(FIXTURE_FILE, 'utf8');
const RECORD = JSON.parse(FIXTURE_TEXT);

console.log('check-ui-fields: the text fields of the app against the record');
const recorded = Object.values(RECORD.places).flat();
check(`the record holds ${recorded.length} field places in ${Object.keys(RECORD.places).length} files, none that could not be drawn, each drawn in English and in Spanish`,
  recorded.length >= 80 && recorded.every((p) => !p.problem && Object.keys(p.cases).length === LANGUAGES.length), `${recorded.length}`);

/** The part of a record that concerns the files of `only` (a Set), or the whole record. */
function recordOf(record, only) {
  if (only === null) return record;
  return { places: Object.fromEntries(Object.entries(record.places).filter(([k]) => only.has(k))) };
}

/** The differences of a tree (`q`), or of the files of `only` in it, from the record, as lines; a reading that throws is one line. */
async function treeDifferences(q, record = RECORD, only = null) {
  try {
    return differencesOf(recordOf(record, only), await readTree(q, only)).map((d) => d.line);
  } catch (e) {
    return [`the reading threw: ${e && e.stack}`];
  }
}
const NOW = await readTree(appSource);
const REAL = differencesOf(RECORD, NOW).map((d) => d.line);
check('every text input and text field of the app sits in the same function, gives its input the same props and its label the same props and children (as source text), and draws, in English and in Spanish, what the record holds',
  REAL.length === 0, REAL.slice(0, 12).join('\n      '));
/** The places of a reading that draw the shared TextField, and those of them given no field. */
const piecePlaces = (reading) => Object.values(reading.places).flat().filter((p) => p.uses === PIECE);
const fieldless = (reading) => piecePlaces(reading).filter((p) => !(p.label && p.input.spreads[0] !== '(no field).input'));
const fields = piecePlaces(NOW);
check(`${fields.length} places draw the shared TextField, and every place that does gives it a field (its label and its input are tied to one field label)`,
  fields.length > 0 && fieldless(NOW).length === 0, `${fields.length}`);
{
  const rel = 'src/screens/SwapScreen.tsx';
  const from = "            field={fieldLabel('custom-slippage', 'Custom maximum slippage in basis points')}\n";
  const text = appSource.text(rel);
  let caught = false;
  let detail = '';
  if (!text.includes(from)) detail = `the mutant could not be built: mutation anchor not found in ${rel}: ${from}`;
  else {
    try {
      caught = fieldless(await readTree(appSource.withOverlay({ [rel]: text.replace(from, '') }), new Set([rel]))).length === 1;
    } catch (e) {
      detail = `the reading threw: ${e && e.message}`;
    }
  }
  check('…mutant caught: a TextField given no field (Swap\'s slippage field)', caught, detail);
}

// ---------------------------------------------------------------------------
// 2. The piece against rules of its own, and mutants
// ---------------------------------------------------------------------------

const element = (type, props) => ({ $$typeof: Symbol.for('react.transitional.element'), type, key: null, props });
const drawn = (node, lang = 'en') => json(inLanguage(lang, () => draw(node)));
/** A look made of plain objects, so that a drawing names each part of the look it used. */
const LOOK = { label: { lookLabel: 1 }, input: { lookInput: 1 }, fill: 'card' };
const FIELD = { text: 'Amount', label: { nativeID: 'field-x-amount' }, input: { accessibilityLabel: 'Amount', accessibilityLabelledBy: 'field-x-amount', accessibilityHint: 'In ETH' } };
const CHANGE = named('setAmount');

/**
 * Every prop a screen gives a text input today, with a value of its own for
 * each (a function named by its prop), as the piece must pass it on. The
 * props that change what the keyboard, the autofill service or the clipboard
 * does are marked: the piece may not add one of them by default.
 */
const FORWARDED = {
  value: '0.5',
  onChangeText: CHANGE,
  placeholder: '0.0',
  placeholderTextColor: 'theme.textMuted',
  keyboardType: 'decimal-pad',
  autoCapitalize: 'none',
  autoCorrect: false,
  spellCheck: false,
  maxLength: 64,
  multiline: true,
  autoFocus: true,
  editable: false,
  onBlur: named('onBlur'),
  onSubmitEditing: named('onSubmitEditing'),
  returnKeyType: 'done',
  submitBehavior: 'blurAndSubmit',
  secureTextEntry: true,
  autoComplete: 'off',
  importantForAutofill: 'no',
  textContentType: 'oneTimeCode',
  contextMenuHidden: true,
  selectTextOnFocus: true,
};
/** The props that change the keyboard, autofill or the clipboard, with a value a default might give each. */
const NO_DEFAULTS = {
  autoCapitalize: '"none"',
  autoCorrect: '{false}',
  spellCheck: '{false}',
  keyboardType: '"default"',
  autoComplete: '"off"',
  importantForAutofill: '"no"',
  textContentType: '"none"',
  secureTextEntry: '{false}',
  contextMenuHidden: '{false}',
  selectTextOnFocus: '{false}',
};

const labelText = (children = 'Amount') => element(RN.Text, { nativeID: 'field-x-amount', style: [LOOK.label, { color: THEME.textMuted }], children });
const inputOf = (props, fill = { backgroundColor: THEME.card }) => element(RN.TextInput, { ...FIELD.input, ...props, style: [LOOK.input, { color: THEME.text, borderColor: THEME.controlBorder, ...fill }] });

/** The rules of TextField, for the component `piece`: [what, holds, detail]. */
function pieceRules(piece) {
  const out = [];
  const base = { look: LOOK, theme: THEME, field: FIELD, children: 'Amount' };
  // A drawing that throws breaks the rule (and is reported), never the suite.
  const rule = (what, props, want, lang = 'en') => {
    let got;
    try {
      got = drawn(element(piece, props), lang);
    } catch (e) {
      out.push([what, false, `the drawing threw: ${e && e.message}`]);
      return;
    }
    out.push([what, got === drawn(want, lang), got]);
  };
  rule(`every prop a screen gives today (${Object.keys(FORWARDED).length}: ${Object.keys(FORWARDED).join(', ')}) reaches the input as given, after the field's spoken name, label it is labelled by and hint; the input takes the look's input style with the text colour, the control border and the card fill; before it, the label spreads the field's nativeID and draws the children in the muted colour with the look's label style`,
    { ...base, ...FORWARDED }, [labelText(), inputOf(FORWARDED)]);
  rule('given only a value and a handler, the input has those, the field\'s spoken name and its style, and no other prop: no default of the piece\'s own',
    { ...base, value: '0.5', onChangeText: CHANGE }, [labelText(), inputOf({ value: '0.5', onChangeText: CHANGE })]);
  rule('a look filled with the background colour fills the input with it',
    { ...base, look: { ...LOOK, fill: 'background' }, value: '' }, [labelText(), element(RN.TextInput, { ...FIELD.input, value: '', style: [LOOK.input, { color: THEME.text, borderColor: THEME.controlBorder, backgroundColor: THEME.background }] })]);
  rule('a look with no fill gives the input no background colour',
    { ...base, look: { ...LOOK, fill: null }, value: '' }, [labelText(), element(RN.TextInput, { ...FIELD.input, value: '', style: [LOOK.input, { color: THEME.text, borderColor: THEME.controlBorder }] })]);
  rule('the children are drawn as given, with no translation of the piece\'s own (an English table entry stays English with Spanish active)',
    { ...base, children: 'Network fee', value: '' }, [labelText('Network fee'), inputOf({ value: '' })], 'es');
  rule('the children may be elements (a <T>, several parts)',
    { ...base, children: [element(RN.Text, { children: 'a' }), ' b'], value: '' }, [labelText([element(RN.Text, { children: 'a' }), ' b']), inputOf({ value: '' })]);
  return out;
}

/** The piece's own source held to holding no state and reading nothing typed: [what, holds, detail]. */
function pieceSourceRules(text) {
  const sf = ts.createSourceFile('TextField.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = sf.statements.find((s) => ts.isFunctionDeclaration(s) && s.name?.text === 'TextField');
  if (!fn) return [['the piece is a function named TextField', false, 'not found']];
  const names = new Set();
  const calls = [];
  const visit = (n) => {
    if (ts.isIdentifier(n)) names.add(n.text);
    if (ts.isCallExpression(n)) calls.push(n.expression.getText(sf));
    ts.forEachChild(n, visit);
  };
  visit(fn.body);
  const read = ['value', 'onChangeText', 'onChange', 'defaultValue', 'console', 'AsyncStorage', 'SecureStore', 'Clipboard', 'setString'].filter((n) => names.has(n));
  return [
    ['it calls no function (no hook, so no state; nothing is called with what is typed)', calls.length === 0, calls.join(', ')],
    ['it names neither the value nor a handler nor a place to keep or log text (value, onChangeText, onChange, defaultValue, console, a store, the clipboard)', read.length === 0, read.join(', ')],
  ];
}

/** A piece compiled from the tree with `rel` changed by the pairs [from, to]; { error } when an anchor is missing. */
async function mutantPiece(pairs, rel = 'src/ui/TextField.tsx', name = 'TextField') {
  let text = appSource.text(rel);
  for (const [from, to] of pairs) {
    if (!text.includes(from)) return { error: `the mutant could not be built: mutation anchor not found in ${rel}: ${from}` };
    text = text.replace(from, to);
  }
  try {
    return { piece: await evaluatorOf(appSource.withOverlay({ [rel]: text })).component(rel, name), text };
  } catch (e) {
    return { error: `the mutant could not be built: ${e && e.message}` };
  }
}

console.log('');
console.log('check-ui-fields: the shared text field (src/ui/TextField.tsx)');
const PIECE_TEXT = appSource.text('src/ui/TextField.tsx');
const TEXT_FIELD = await evaluatorOf(appSource).component('src/ui/TextField.tsx', 'TextField');
for (const [what, holds, got] of pieceRules(TEXT_FIELD)) check(what, holds, got);
for (const [what, holds, got] of pieceSourceRules(PIECE_TEXT)) check(what, holds, got);

const SIGNATURE = '{ look, theme, field, children, ...input }';
const PIECE_MUTANTS = [
  ...Object.keys(FORWARDED).map((p) => [`${p} dropped on its way to the input`, [[SIGNATURE, `{ look, theme, field, children, ${p}: _dropped, ...input }`]]]),
  ...Object.entries(NO_DEFAULTS).map(([p, v]) => [`a default ${p}=${v} added by the piece`, [['        {...input}\n', `        {...input}\n        ${p}=${v}\n`]]]),
  ['…or added before the screen\'s props (autoCorrect, which a screen that gives none would then get)', [['        {...field.input}\n', '        {...field.input}\n        autoCorrect={false}\n']]],
  ['the field\'s spoken name not given to the input', [['        {...field.input}\n', '']]],
  ['the field\'s nativeID not given to the label', [['<Text {...field.label} ', '<Text ']]],
  ['the label in the text colour', [['[look.label, { color: theme.textMuted }]', '[look.label, { color: theme.text }]']]],
  ['the label without the look\'s label style', [['[look.label, { color: theme.textMuted }]', '[{ color: theme.textMuted }]']]],
  ['the children not drawn', [['        {children}\n', '']]],
  ['the input without the look\'s input style', [['          look.input,\n', '']]],
  ['the input in the muted colour', [['? { color: theme.text, borderColor: theme.controlBorder }', '? { color: theme.textMuted, borderColor: theme.controlBorder }']]],
  ['the input\'s border in the border colour instead of the control border', [['            : { color: theme.text, borderColor: theme.controlBorder, backgroundColor', '            : { color: theme.text, borderColor: theme.border, backgroundColor']]],
  ['the fill ignored (always the card)', [['backgroundColor: theme[look.fill]', 'backgroundColor: theme.card']]],
  ['no fill drawn when the look has one', [['look.fill === null\n', 'look.fill !== undefined\n']]],
  ['the screen\'s props given to the label as well', [['<Text {...field.label} ', '<Text {...field.label} {...input} ']]],
  // A hook outside a renderer throws and React logs it, so the mutant calls a
  // plain function where a hook would be called: the source rule catches both.
  ['a function called in the body, where a hook keeping state would be', [['  return (\n    <>', '  void String(field.text);\n  return (\n    <>']]],
  ['what is typed logged', [['  return (\n    <>', '  console.log(input.value);\n  return (\n    <>']]],
  ['the handler wrapped (the piece reads what is typed)', [['        {...input}\n', '        {...input}\n        onChangeText={(text) => input.onChangeText?.(text)}\n']]],
];
for (const [what, pairs] of PIECE_MUTANTS) {
  const m = await mutantPiece(pairs);
  if (m.error) {
    check(`…mutant caught: ${what}`, false, m.error);
    continue;
  }
  // A mutant that logs what is typed would print among the results: the
  // console is quiet while its drawings are made.
  const { log } = console;
  console.log = () => {};
  let rules;
  try {
    rules = pieceRules(m.piece);
  } finally {
    console.log = log;
  }
  check(`…mutant caught: ${what}`, rules.some(([, holds]) => !holds) || pieceSourceRules(m.text).some(([, holds]) => !holds));
}

// ---------------------------------------------------------------------------
// 3. Mutants of the looks and the screens, against the record
// ---------------------------------------------------------------------------

/** A mutant of one file, read for the places of the file named (a look's file is compiled from the mutant). */
async function siteMutant(what, rel, from, to, readFile = rel) {
  const text = appSource.text(rel);
  if (!text.includes(from)) {
    check(`…mutant caught: ${what}`, false, `the mutant could not be built: mutation anchor not found in ${rel}: ${from}`);
    return;
  }
  const lines = await treeDifferences(appSource.withOverlay({ [rel]: text.replace(from, to) }), RECORD, new Set([readFile]));
  const threw = lines.find((l) => l.startsWith('the reading threw'));
  check(`…mutant caught: ${what}`, lines.length > 0 && !threw, threw ?? 'the mutant was built and drew what the record holds');
}

console.log('');
console.log('check-ui-fields: mutants of the looks and of the screens, each caught against the record');
let SITE_MUTANTS = [];
try {
  SITE_MUTANTS = JSON.parse(readFileSync(join(HERE, 'fixtures', 'ui-fields-mutants.json'), 'utf8')).mutants;
} catch (e) {
  check('the mutants of the looks and the screens are read (scripts/fixtures/ui-fields-mutants.json)', false, String(e && e.message));
}
check(`at least twelve mutants of the looks and the screens (${SITE_MUTANTS.length})`, SITE_MUTANTS.length >= 12);
for (const m of SITE_MUTANTS) await siteMutant(m.what, m.file, m.from, m.to, m.read ?? m.file);

// ---------------------------------------------------------------------------
// The helper's additions (ui-pieces-eval.mjs), with mutants of a copy of it
// ---------------------------------------------------------------------------

const SAMPLE_REL = 'src/zz-fields-sample.tsx';
const SAMPLE = [
  "import { Text, TextInput } from 'react-native';",
  "const styles = { input: { borderWidth: 1 }, hint: { fontSize: 13 } };",
  'const label = (s: string) => `L:${s}`;',
  'export function Sample({ amount }: { amount: string }) {',
  '  const theme = useTheme();',
  "  const inputStyle = [styles.input, { color: theme.text }];",
  "  const broken = (amount as any).list.map((x: string) => x);",
  '  return (',
  '    <>',
  '      <Text style={styles.hint}>Amount</Text>',
  // `label` read beside a handler whose parameter is also `label`, and a
  // handler parameter (`typed`) that is no free name of the element.
  '      <TextInput value={amount} onChangeText={setAmount} style={inputStyle} extra={broken} placeholder={label(\'0.0\')} onSubmitEditing={(label: string) => setAmount(label)} onBlur={(typed: string) => setAmount(typed)} />',
  '    </>',
  '  );',
  '}',
].join('\n');

/** How the helper draws an unnamed function given as a prop (the handlers of the sample). */
const DRAWN_HANDLER = 'fn:(a function)';

/** The helper's additions, for a loaded copy `m` of it: [what, holds, detail]. */
async function helperRules(m) {
  const out = [];
  const s = m.symbolic('form.amount');
  out.push(['symbolic: as text, as JSON and as a drawn function it is its path; a property and a call extend the path',
    `${s}` === '‹form.amount›' && JSON.stringify({ s }) === '{"s":"‹form.amount›"}' && `${s.text}` === '‹form.amount.text›' && `${s()}` === '‹form.amount(…)›' &&
      json(m.draw({ $$typeof: Symbol.for('react.transitional.element'), type: m.RN.Text, key: null, props: { onPress: s } })) === json([{ el: 'Text', props: { onPress: 'fn:‹form.amount›' }, children: [] }]),
    `${s} ${s.text} ${s()}`]);
  out.push(['symbolic: no keys of its own (a spread of it adds nothing), not iterable, not a promise', json({ ...s }) === '{}' && s.then === undefined && s[Symbol.iterator] === undefined, json({ ...s })]);
  const q = appSource.withOverlay({ [SAMPLE_REL]: SAMPLE });
  const ev = m.createEvaluator(q, join(DIR, `h${(scratch += 1)}`));
  const sf = q.parse(SAMPLE_REL);
  const fn = sf.statements.find((st) => ts.isFunctionDeclaration(st));
  const [, styleSt, brokenSt] = fn.body.statements;
  const nodes = [];
  const find = (n) => {
    if ((ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) && ['Text', 'TextInput'].includes(openingOf(n).tagName.getText())) nodes.push(n);
    else ts.forEachChild(n, find);
  };
  find(fn.body);
  try {
    const { fn: f, free } = await ev.fragment(SAMPLE_REL, nodes, [styleSt, brokenSt]);
    const env = new Proxy({}, { get: (_t, k) => (k === '__fallback' ? (n) => `fallback:${n}` : k === 'theme' ? m.THEME : k === 'amount' ? '0.5' : m.named(String(k))) });
    const got = m.draw(f(env));
    const want = [{ el: 'Text', props: { style: { fontSize: 13 } }, children: ['Amount'] },
      { el: 'TextInput', props: { extra: 'fallback:broken', onBlur: DRAWN_HANDLER, onChangeText: 'fn:setAmount', onSubmitEditing: DRAWN_HANDLER, placeholder: 'L:0.0', style: { borderWidth: 1, color: 'theme.text' }, value: '0.5' }, children: [] }];
    out.push(['fragment: the elements drawn in order, the locals given evaluated first (an input style from the theme), a local that throws taking the environment\'s fallback, every other name from the environment; the free names are the ones neither the file\'s top nor the locals declare; a handler\'s parameter hides a name only inside the handler (the file\'s `label` is still read beside it, and `typed` is no free name)',
      json(got) === json(want) && json(free) === json(['amount', 'setAmount', 'theme']), `${json(got)} free ${json(free)}`]);
    const bare = await ev.fragment(SAMPLE_REL, [nodes[1]], []);
    const bareStyle = m.draw(bare.fn(env))[0]?.props?.style;
    out.push(['fragment: a local not given stays a name of the environment (the input style is then the environment\'s value, not the local\'s)',
      json(bare.free) === json(['amount', 'broken', 'inputStyle', 'setAmount']) && json(bareStyle) !== json(want[1].props.style), `${json(bare.free)} ${json(bareStyle)}`]);
  } catch (e) {
    out.push(['fragment: the sample is drawn', false, String(e && e.stack)]);
  }
  return out;
}

console.log('');
console.log('check-ui-fields: the helper\'s additions (ui-pieces-eval.mjs: fragment, symbolic)');
const EVAL_MODULE = await import('./ui-pieces-eval.mjs');
for (const [what, holds, got] of await helperRules(EVAL_MODULE)) check(what, holds, got);
const EVAL_LOADER = mutantLoader({ root: HERE, tag: 'ui-fields-eval' });
const EVAL_MUTANTS = [
  ['symbolic without its path as text', "if (key === Symbol.toPrimitive || key === 'toString' || key === 'valueOf' || key === 'toJSON') return () => shown;", "if (key === Symbol.toPrimitive || key === 'toString' || key === 'valueOf' || key === 'toJSON') return () => '‹›';"],
  ['symbolic not extending the path of a property', 'return symbolic(`${path}.${key}`);', 'return symbolic(path);'],
  ['symbolic drawn as an unnamed function', '      if (key === FN_NAME) return shown;\n', ''],
  ['symbolic with a key of its own', '    ownKeys: () => [],\n    getOwnPropertyDescriptor: () => undefined,\n', "    ownKeys: () => ['x'],\n    getOwnPropertyDescriptor: () => ({ value: 1, enumerable: true, configurable: true }),\n"],
  ['fragment not evaluating the locals (each from the environment instead)', '        ...localText,\n', ''],
  ['fragment rethrowing a local that throws', '      return __env.__fallback(name);', '      throw new Error(name);'],
  ['a handler\'s parameter hiding the name for the whole element (as the helper did before: `label(\'0.0\')` beside it not provided)', '    if (!top && isFunctionLike(n)) {', '    if (false) {'],
  ['a handler\'s parameter not hiding the name inside the handler (`typed` reported as a free name)', 'if (referencedIn(n).has(n.text) && !bound.has(n.text)) out.add(n.text);', 'if (referencedIn(n).has(n.text)) out.add(n.text);'],
  ['fragment drawing only the first element', "  return (<>${nodes.map((n) => n.getText(sf)).join('\\n')}</>);`,", '  return (<>${nodes[0].getText(sf)}</>);`,'],
];
for (const [what, from, to] of EVAL_MUTANTS) {
  let m;
  try {
    m = await EVAL_LOADER.mutate('ui-pieces-eval.mjs', [[from, to]]);
  } catch (e) {
    check(`…mutant caught: ${what}`, false, `the mutant could not be built: ${e && e.message}`);
    continue;
  }
  let rules;
  try {
    rules = await helperRules(m);
  } catch (e) {
    rules = [['threw', false, String(e)]];
  }
  check(`…mutant caught: ${what}`, rules.some(([, holds]) => !holds));
}

// ---------------------------------------------------------------------------
// The record's commands
// ---------------------------------------------------------------------------

console.log('');
console.log('check-ui-fields: --update-record and --record');
mkdirSync(DIR, { recursive: true });
const RECORD_COPY = join(DIR, 'record-copy.json');
const withLabel = Object.entries(RECORD.places).find(([, list]) => list.some((p) => p.label !== null));
const firstFile = withLabel[0];
const firstIndex = withLabel[1].findIndex((p) => p.label !== null);

/** The update run on a copy of the record changed by `change`, against the reading `given`: { status, written, lines, after }. */
async function updateCase(change, flags, given = NOW) {
  const copy = JSON.parse(FIXTURE_TEXT);
  change(copy);
  const text = `${JSON.stringify(copy, null, 1)}\n`;
  writeFileSync(RECORD_COPY, text);
  const lines = [];
  const { status } = await updateRecord(appSource, RECORD_COPY, new Set(flags), (l) => lines.push(l), given);
  const after = readFileSync(RECORD_COPY, 'utf8');
  return { status, written: after !== text, lines, after };
}
const place = (r) => r.places[firstFile][firstIndex];
const nothing = await updateCase(() => {}, []);
check('nothing differs: "nothing written", and the record is left as it is', nothing.status === 'nothing' && !nothing.written, nothing.lines.join(' | '));
const children = await updateCase((r) => { place(r).label.children = '3 chars, sha256 0'; }, []);
check('only the children of a label differ: written without a flag, and the record written is the tree as read (nothing differs from it after)',
  children.status === 'written' && children.written && differencesOf(JSON.parse(children.after), NOW).length === 0 && children.lines.some((l) => / children: /.test(l)), children.lines.join(' | '));
const KINDS = [
  ['a prop that reaches the input', '--accept-attribute-changes', (r) => { place(r).input.attributes.maxLength = '{1}'; }, / attributes: input maxLength \{1\} -> /],
  ['a prop spread on the input', '--accept-attribute-changes', (r) => { place(r).input.spreads = ['other.input']; }, / attributes: input spreads \["other\.input"\] -> /],
  ['a prop of the label', '--accept-attribute-changes', (r) => { place(r).label.attributes.accessibilityLabel = '"Elsewhere"'; }, / attributes: label accessibilityLabel "Elsewhere" -> /],
  ['the function a place sits in', '--accept-element-changes', (r) => { place(r).within = 'Elsewhere'; }, / element: within "Elsewhere" -> /],
  ['what a place draws', '--accept-rendering-changes', (r) => { place(r).cases['lang=es'] = '0000000000000000'; }, / rendering: drawn differently in lang=es/],
  ['a place gone from the tree', '--accept-places-added-or-gone', (r) => { r.places[firstFile].push({ ...place(r), within: 'Gone' }); }, / gone: /],
  ['a place added to the tree', '--accept-places-added-or-gone', (r) => { r.places[firstFile].splice(firstIndex, 1); }, / added: /],
];
for (const [what, flag, change, line] of KINDS) {
  const without = await updateCase(change, []);
  const other = await updateCase(change, Object.values(ACCEPT_FLAGS).filter((f) => f !== flag));
  const withFlag = await updateCase(change, [flag]);
  check(`${what}: printed, refused without ${flag} (nothing written, exit 1) and with every other flag, written with it`,
    without.status === 'refused' && !without.written && without.lines.some((l) => line.test(l)) && without.lines.some((l) => l.includes(flag)) &&
      other.status === 'refused' && !other.written && withFlag.status === 'written' && withFlag.written && differencesOf(JSON.parse(withFlag.after), NOW).length === 0,
    `${without.lines.join(' | ')} || ${other.status} || ${withFlag.status}`);
}
const broken = JSON.parse(JSON.stringify(NOW));
broken.places[firstFile][firstIndex] = { ...broken.places[firstFile][firstIndex], problem: 'it could not be drawn' };
const problem = await updateCase(() => {}, Object.values(ACCEPT_FLAGS), broken);
check('a place that cannot be drawn: refused with every flag, nothing written', problem.status === 'refused' && !problem.written && problem.lines.some((l) => /could not be drawn/.test(l)), problem.lines.join(' | '));
const runCommand = (args, env = {}) => spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...args], { cwd: APP_ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
writeFileSync(RECORD_COPY, FIXTURE_TEXT);
const unknown = runCommand(['--update-record', '--accept-everything'], { [RECORD_FILE_ENV]: RECORD_COPY });
check('a flag that is not one of the four is refused before anything is read (exit 1, the record copy unchanged)',
  unknown.status === 1 && /unknown flag\(s\) --accept-everything/.test(unknown.stdout) && readFileSync(RECORD_COPY, 'utf8') === FIXTURE_TEXT, `${unknown.status} ${unknown.stdout}`);
const whole = runCommand(['--update-record'], { [RECORD_FILE_ENV]: RECORD_COPY });
check('the command on the tree as it is, pointed at a copy of the record by the environment: "nothing differs", exit 0, the copy unchanged',
  whole.status === 0 && /nothing differs from the record; nothing written/.test(whole.stdout) && readFileSync(RECORD_COPY, 'utf8') === FIXTURE_TEXT, `${whole.status} ${whole.stdout}`);
const again = runCommand(['--record']);
check('--record refuses a tree that has the shared piece (exit 1, the record unchanged)',
  again.status === 1 && /use --update-record\. Nothing written\./.test(again.stdout) && readFileSync(FIXTURE_FILE, 'utf8') === FIXTURE_TEXT, `${again.status} ${again.stdout}`);

console.log('');
console.log(`check-ui-fields: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
