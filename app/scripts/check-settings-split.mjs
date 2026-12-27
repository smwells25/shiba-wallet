// Entirely OFFLINE: the Settings screen was split into section components
// (src/screens/settings/<Name>Section.tsx and a few shared files), and the
// route component src/screens/SettingsScreen.tsx draws them in its one
// scroll. The split is meant to be a move and nothing else: nothing a user
// sees or hears changes. This suite shows it against a record of the screen
// taken before the move (fixtures/settings-split-before.json), asked over
// every part of the screen (screen-parts.mjs):
//
//   1. the scroll: the root ScrollView's children, with each NEW section
//      component's element replaced by the JSX that section returns, are the
//      children of the scroll before, one for one, in the same order and with
//      the same attributes and children (as source text);
//   2. every other JSX element of the screen (in the rows, the PIN section,
//      the custom networks section and the rest) exists once, in the function
//      of the same name, with the same text;
//   3. every named function and handler that existed before has its text from
//      before, and the route component's statements before its return are
//      the same: nothing was renamed, so no name differs;
//   4. every style of the stylesheet exists once, with the same properties;
//      a font size or weight named by a step of the type scale
//      (`typeScale.<step>.fontSize` or `.fontWeight`, imported from
//      src/theme-tokens.ts) is read as the number or weight that
//      fixtures/type-scale.json records as `before` for that place, provided
//      the list has the place, names that same step for it, and, where the
//      step draws another size than before, records the move with a row of
//      the look review's table and that size as `now` (check-type-scale.mjs
//      holds the list and its rows to their rules); a weight named so must be
//      the weight from before;
//   5. every string written in the screen (each string id, sentence and
//      value) is still written, as often as before; only import paths differ;
//   6. the wallet's wipe is taken from useWallet() once, as before;
//   7. each section component is drawn once, as a plain element of the scroll
//      (never under a condition), is handed every value it reads as a prop of
//      the same name (`x={x}`), and does nothing before its return but read
//      the theme and the string accessor;
//   8. the state that several places share stays the screen's own and is
//      handed to each section that reads it (the COUPLINGS list below);
//   9. each place listed in STRING_TABLE_MOVES is found exactly once, the
//      text before it names is in the record, and the entry it asks for shows
//      what the removed constant showed, in English and in Spanish.
//
// The differences the suite allows, and nothing else:
//
//   - spacing and line breaks (each run of white space is read as one space);
//   - import declarations (a moved file imports from its new folder);
//   - `export` in front of a function that moved to a file of its own;
//   - the new section components themselves (their element in the scroll,
//     the parameter list, the type of their props, `const theme =
//     useTheme();` and `const { … } = useI18n();` before their return);
//   - a string that is a type (the route name in the type of the screen's
//     navigation prop, which a section's props now name as well);
//   - a section that was drawn under a condition in the scroll returns that
//     same conditional expression (`{c ? <View>…</View> : null}`) and is drawn
//     without one;
//   - where code stands: in which file, and where in a file;
//   - a font size or weight of the stylesheet named by a step of the type
//     scale, under the conditions of rule 4 (it also counts, for rule 5, as
//     the weight string it replaced);
//   - a sentence that a wallet module exported as an English constant, which
//     the screen showed translated and which now lives only in the string
//     table, asked of the table instead: each such place is listed in
//     STRING_TABLE_MOVES with its text now and its text before, and rule 9
//     holds it to the record of check-wallet-words.mjs
//     (fixtures/wallet-words-before.json): the entry it asks for is the one
//     the constant was recorded as, its English is the constant's value, and
//     its Spanish is what the translating sink made of that value. Each listed
//     place is written back as it was before the other rules read the tree.
//
// Each rule is shown to catch a planted mutant. A mutant that cannot be built
// (its anchor is gone) is a FAIL line, never a silent pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-settings-split.mjs
//
// The fixture was taken from the tree before the move with
//   node scripts/check-settings-split.mjs --record <the app folder of that tree>
// which reads only that folder; running it again on a checkout of the same
// commit gives the same file.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { check, failed, passed } from './harness.mjs';
import { appSource, createSourceQuery } from './source-query.mjs';
import { functionIn, mutantCaught, removed, screenParts } from './screen-parts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'settings-split-before.json');
/** The places whose font size names a step of the type scale, with the size and weight each had before and has now. */
const TYPE_SCALE_LIST = JSON.parse(readFileSync(join(HERE, 'fixtures', 'type-scale.json'), 'utf8'));
const { typeScale: SCALE } = await import('../src/theme-tokens.ts');
const TOKENS_REL = 'src/theme-tokens.ts';
/** The record of the wallet layer's English constants, each with its string id and its English (check-wallet-words.mjs). */
const WALLET_WORDS_RECORD = JSON.parse(readFileSync(join(HERE, 'fixtures', 'wallet-words-before.json'), 'utf8'));
/** The string table's accessors that rule 9 reads entries with (a mutant hands in others). */
const LANGUAGE = await import('../src/i18n/index.ts');
const SCREEN = 'Settings';
const COMPONENT = 'SettingsScreen';
const ROOT = 'ScrollView';
const norm = (text) => text.replace(/\s+/g, ' ').trim();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** What a section may do before its return: read the theme and the string accessor. */
const SECTION_PREAMBLE = /^(const theme = useTheme\(\);|const \{ (?:t|tx|localize)(?:, (?:t|tx|localize))* \} = useI18n\(\);)$/;

/**
 * The places where a sentence that a wallet module exported as an English
 * constant is now asked of the string table: [file, the text now, the text
 * before, the constant]. The text before shows the constant through a sink
 * that translates it (WarningBox, localize), so the screen showed the table's
 * entry for it in either language; the text now asks for that entry by id.
 */
const STRING_TABLE_MOVES = [
  ['src/screens/settings/CustomNetworksSection.tsx', "<WarningBox>{t('settings.custom.readOnly')}</WarningBox>", '<WarningBox>{CUSTOM_NETWORKS_READ_ONLY_MESSAGE}</WarningBox>', 'CUSTOM_NETWORKS_READ_ONLY_MESSAGE'],
  ['src/screens/settings/CustomNetworksSection.tsx', "{t('settings.custom.symbolNote')}", '{localize(NATIVE_SYMBOL_NOTE)}', 'NATIVE_SYMBOL_NOTE'],
];

/**
 * Tree `q` with each place of `moves` written back as it was: { q, problems }.
 * A place is written back only when its text now is found exactly once in its
 * file, its text before is in the record's elements, and the id it asks for
 * is the one `record` gives the constant, with the constant's English as its
 * English entry and, in Spanish, what localize made of that English. A place
 * that fails any of these is a problem and is left as it is, so the other
 * rules see it as well.
 */
function movesWrittenBack(q, before, moves, record, { translateIn, localizeIn } = LANGUAGE) {
  const problems = [];
  const texts = new Map();
  for (const [rel, now, was, constant] of moves) {
    const where = `${rel}: ${now}`;
    const text = texts.get(rel) ?? q.text(rel);
    const found = text.split(now).length - 1;
    if (found !== 1) { problems.push(`${where} is found ${found} times, not once`); continue; }
    if (!before.jsx.some((e) => e.includes(norm(was)))) { problems.push(`${where}: the record holds no element with ${was}`); continue; }
    const id = /\bt\('([^']+)'\)/.exec(now)?.[1];
    const recorded = record.constants[constant];
    if (!id || !recorded) { problems.push(`${where}: ${id ? `the record of the wallet's words has no constant ${constant}` : 'it asks for no string id'}`); continue; }
    if (recorded.key !== id) { problems.push(`${where} asks for ${id}; ${constant} was recorded as ${recorded.key}`); continue; }
    if (translateIn('en', id) !== recorded.en) { problems.push(`${where}: the English entry of ${id} is not the value recorded for ${constant}`); continue; }
    if (translateIn('es', id) !== localizeIn('es', recorded.en)) { problems.push(`${where}: the Spanish entry of ${id} is not what localize made of ${constant}`); continue; }
    texts.set(rel, text.replace(now, was));
  }
  return { q: texts.size === 0 ? q : q.withOverlay(Object.fromEntries(texts)), problems };
}

/**
 * The state several places share: the name the screen declares, and the
 * sections it must be handed to. The screen's own handlers that read or write
 * the same state (the wipe step and the reveal for `revealed`, the wipe
 * dialog for appPinOn, settingsLockKind and importedNames, the scroll to a
 * section for onSectionLayout) stay in the screen, where the other rules of
 * this suite and check-wipe-check.mjs read them.
 */
const COUPLINGS = [
  ['revealed', ['BackupSection']],
  ['setRevealed', ['BackupSection']],
  ['onReveal', ['BackupSection']],
  ['importedNames', ['BackupSection']],
  ['protectionView', ['PhraseProtectionSection']],
  ['onProtect', ['PhraseProtectionSection']],
  ['phraseState', ['ReadinessSection']],
  ['appPinOn', ['PrivacySection', 'ScreenProtectionSection']],
  ['settingsLockKind', ['PrivacySection', 'ScreenProtectionSection']],
  ['onSectionLayout', ['NetworkEndpointsSection', 'HistoryIndexerSection', 'NftIndexerSection']],
  ['accounts', ['NetworkEndpointsSection', 'HistoryIndexerSection', 'NftIndexerSection', 'SwapsSection']],
  ['evmEndpoints', ['HistoryIndexerSection', 'NftIndexerSection', 'AccountAbstractionSection']],
  ['evmChain', ['TokensSection', 'DeveloperSection']],
  ['testNetwork', ['DeveloperSection']],
  ['setTestNetwork', ['DeveloperSection']],
];

// ---------------------------------------------------------------------------
// Reading a tree
// ---------------------------------------------------------------------------

function walk(node, visit) {
  if (visit(node) === false) return;
  ts.forEachChild(node, (child) => walk(child, visit));
}

const isJsx = (n) => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n);

/** A named function: a declaration, or a const whose value is a function (also through useCallback / useMemo). */
function functionName(n) {
  if (ts.isFunctionDeclaration(n) && n.name) return n.name.text;
  if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
    let init = n.initializer;
    while (ts.isCallExpression(init) && init.arguments.length > 0 && /^(useCallback|useMemo)$/.test(init.expression.getText())) init = init.arguments[0];
    if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return n.name.text;
  }
  return null;
}

/** The names of the named functions around a node, outermost first, joined by '/'. */
function keyOf(node) {
  const names = [];
  for (let p = node; p; p = p.parent) {
    const name = functionName(p);
    if (name) names.unshift(name);
  }
  return names.join('/');
}

/** A function's text without `export` in front of it. */
function functionText(n) {
  const text = n.getText();
  return norm(text.replace(/^export\s+(default\s+)?/, ''));
}

/** The expression a function returns at the end of its body, with its parentheses taken off. */
function returnedExpression(fn) {
  let e = null;
  if (fn.body && ts.isBlock(fn.body)) {
    const last = fn.body.statements.at(-1);
    e = last && ts.isReturnStatement(last) ? last.expression : null;
  } else if (fn.body) {
    e = fn.body;
  }
  while (e && ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

/** The function node of a named function (the declaration, or the const's function value). */
function functionNode(n) {
  if (ts.isFunctionDeclaration(n)) return n;
  let init = n.initializer;
  while (ts.isCallExpression(init)) init = init.arguments[0];
  return init;
}

/** `typeScale.<step>.<property>` as { step, property }, or null. */
function stepReference(node) {
  if (!ts.isPropertyAccessExpression(node)) return null;
  const inner = node.expression;
  if (!ts.isPropertyAccessExpression(inner) || !ts.isIdentifier(inner.expression) || inner.expression.text !== 'typeScale') return null;
  if (node.name.text !== 'fontSize' && node.name.text !== 'fontWeight') return null;
  return { step: inner.name.text, property: node.name.text };
}

/**
 * The text of one style of a stylesheet (`<sheet>.<name>` in `rel`) with each
 * step of the type scale it names written as the number or weight the
 * type-scale list records as `before` for that place: { text, weights,
 * problems }. `weights` are the weight strings so written back (rule 5 reads
 * them as the strings they replaced). A step the list does not name for the
 * place, a place the list does not hold, a size drawn other than before
 * without a move the list records with a row, and a weight drawn other than
 * before are problems; the step is then left as written, so that the style's
 * text also differs from the record.
 */
function styleAsBefore(q, rel, sheet, name, node, list, scale) {
  const refs = [];
  walk(node, (n) => {
    const ref = stepReference(n);
    if (ref) refs.push({ node: n, ...ref });
    return ref === null;
  });
  const problems = [];
  const weights = [];
  if (refs.length === 0) return { text: node.getText(), weights, problems };
  const imported = q.imports(rel).find((i) => i.local === 'typeScale' && !i.typeOnly);
  if (!imported || imported.imported !== 'typeScale' || q.resolveModule(rel, imported.module) !== TOKENS_REL) problems.push(`${rel} names typeScale, which it does not import from ${TOKENS_REL}`);
  const where = `${rel} ${sheet}.${name}`;
  const place = list.places.find((p) => p.file === rel && p.place === `${sheet}.${name}`);
  const start = node.getStart();
  let text = node.getText();
  for (const ref of [...refs].reverse()) {
    const written = `typeScale.${ref.step}.${ref.property}`;
    if (!place) {
      problems.push(`${where} names ${written}; the type-scale list has no such place`);
      continue;
    }
    if (place.step !== ref.step) {
      problems.push(`${where} names ${written}; the type-scale list says ${place.step}`);
      continue;
    }
    let shown;
    if (ref.property === 'fontSize') {
      const drawn = scale[ref.step]?.fontSize;
      if (drawn !== place.before.fontSize && (typeof place.row !== 'string' || place.row === '' || place.now.fontSize !== drawn)) {
        problems.push(`${where} is drawn at ${drawn} by ${written}, not at ${place.before.fontSize} as before, and the type-scale list records no move of it to ${drawn} with a row of the table`);
        continue;
      }
      shown = String(place.before.fontSize);
    } else {
      const drawn = scale[ref.step]?.fontWeight;
      if (place.before.fontWeight === undefined || drawn !== place.before.fontWeight) {
        problems.push(`${where} is drawn at weight ${drawn} by ${written}; before it was ${place.before.fontWeight}`);
        continue;
      }
      shown = `'${place.before.fontWeight}'`;
      weights.push(place.before.fontWeight);
    }
    text = text.slice(0, ref.node.getStart() - start) + shown + text.slice(ref.node.end - start);
  }
  return { text, weights, problems };
}

/**
 * The reading of the screen in tree `q`. `before` is the record of the screen
 * before the move (null when recording): a function of the parts whose name
 * the record does not hold, and which the scroll draws as a direct child, is a
 * NEW section component. `list` and `scale` are the type-scale list and the
 * type scale its steps are read with (rule 4).
 */
function readTree(q, before, list = TYPE_SCALE_LIST, scale = SCALE) {
  const parts = screenParts(q, SCREEN);
  const named = [];
  for (const rel of parts) {
    walk(q.parse(rel), (n) => {
      const name = functionName(n);
      if (name) named.push({ rel, node: n, key: keyOf(n), name });
      return true;
    });
  }
  const keys = new Map();
  for (const f of named) {
    if (!keys.has(f.key)) keys.set(f.key, []);
    keys.get(f.key).push(f);
  }
  const component = (keys.get(COMPONENT) ?? [])[0];
  if (!component) throw new Error(`no ${COMPONENT} in the parts`);
  let scroll = null;
  walk(component.node, (n) => {
    if (scroll) return false;
    if (ts.isJsxElement(n) && n.openingElement.tagName.getText() === ROOT) {
      scroll = n;
      return false;
    }
    return true;
  });
  if (!scroll) throw new Error(`no <${ROOT}> in ${COMPONENT}`);
  const oldNames = before ? new Set(Object.keys(before.functions)) : null;
  const sections = new Map(); // name -> { def, element }
  const scrollChildren = [];
  const sectionUses = [];
  for (const child of scroll.children) {
    if (ts.isJsxText(child) && child.getText().trim() === '') continue;
    const opening = ts.isJsxSelfClosingElement(child) ? child : ts.isJsxElement(child) ? child.openingElement : null;
    const tag = opening ? opening.tagName.getText() : null;
    const defs = tag && oldNames && !oldNames.has(tag) ? keys.get(tag) ?? [] : [];
    if (defs.length === 1) {
      const def = defs[0];
      const e = returnedExpression(functionNode(def.node));
      sectionUses.push(tag);
      sections.set(tag, { def, element: child, returned: e });
      scrollChildren.push(e === null ? `(${tag} returns nothing)` : norm(isJsx(e) ? e.getText() : `{${e.getText()}}`));
    } else {
      scrollChildren.push(norm(child.getText()));
    }
  }
  const inside = (n, outer) => outer && n.getSourceFile() === outer.getSourceFile() && n.getStart() >= outer.getStart() && n.end <= outer.end;
  const jsx = [];
  for (const rel of parts) {
    walk(q.parse(rel), (n) => {
      if (!isJsx(n)) return true;
      const inSection = [...sections.values()].some((s) => inside(n, s.returned));
      if (!inside(n, scroll) && !inSection) jsx.push(`${keyOf(n) || '(module)'}: ${norm(n.getText())}`);
      return false;
    });
  }
  jsx.sort();
  const functions = {};
  const duplicates = [];
  for (const [key, list] of keys) {
    if (list.length > 1) duplicates.push(`${key} (${list.length} times)`);
    if (key === COMPONENT || sections.has(key.split('/')[0])) continue;
    functions[key] = functionText(list[0].node);
  }
  const body = functionNode(component.node).body;
  const statements = body.statements.slice(0, -1).map((s) => norm(s.getText()));
  const styles = {};
  const styleProblems = [];
  let sheets = 0;
  const strings = [];
  let wipeTakers = 0;
  for (const rel of parts) {
    walk(q.parse(rel), (n) => {
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n))) return false;
      if (ts.isCallExpression(n) && n.expression.getText() === 'StyleSheet.create' && n.arguments[0] && ts.isObjectLiteralExpression(n.arguments[0])) {
        sheets += 1;
        const sheet = ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name) ? n.parent.name.text : '(no name)';
        for (const p of n.arguments[0].properties) {
          const read = styleAsBefore(q, rel, sheet, p.name.getText(), p.initializer ?? p, list, scale);
          styles[p.name.getText()] = norm(read.text);
          strings.push(...read.weights);
          styleProblems.push(...read.problems);
        }
      }
      // A string that is a type (the screen's route name in a props type) is not written on screen.
      if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !ts.isLiteralTypeNode(n.parent)) strings.push(n.text);
      if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
        const key = n.propertyName ? n.propertyName.getText() : n.name.getText();
        const decl = n.parent.parent;
        if (key === 'wipe' && ts.isVariableDeclaration(decl) && decl.initializer && decl.initializer.getText() === 'useWallet()') wipeTakers += 1;
      }
      return true;
    });
  }
  strings.sort();
  return { parts, scroll, scrollChildren, sections, sectionUses, jsx, functions, duplicates, statements, styles, styleProblems, sheets, strings, wipeTakers };
}

/** What the fixture holds: the reading of the screen before the move. */
function recordOf(r) {
  return { scroll: r.scrollChildren, jsx: r.jsx, functions: r.functions, statements: r.statements, styles: r.styles, strings: r.strings, wipeTakers: r.wipeTakers };
}

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

function listDiff(name, a, b) {
  const count = (list) => list.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map());
  const ca = count(a);
  const cb = count(b);
  const out = [];
  for (const [x, n] of ca) if ((cb.get(x) ?? 0) < n) out.push(`${name} missing: ${x.slice(0, 160)}`);
  for (const [x, n] of cb) if ((ca.get(x) ?? 0) < n) out.push(`${name} new: ${x.slice(0, 160)}`);
  return out;
}

/** Problems with each rule, by rule: { scroll, jsx, functions, statements, styles, strings, wipe, sections, couplings, moves }. */
function problemsOf(q, before, list = TYPE_SCALE_LIST, scale = SCALE, moves = STRING_TABLE_MOVES, record = WALLET_WORDS_RECORD, language = LANGUAGE) {
  let r;
  let moved;
  try {
    moved = movesWrittenBack(q, before, moves, record, language);
    r = readTree(moved.q, before, list, scale);
  } catch (e) {
    const all = `the tree could not be read: ${e && e.message}`;
    return Object.fromEntries(['scroll', 'jsx', 'functions', 'statements', 'styles', 'strings', 'wipe', 'sections', 'couplings', 'moves'].map((k) => [k, [all]]));
  }
  const p = { scroll: [], jsx: [], functions: [], statements: [], styles: [], strings: [], wipe: [], sections: [], couplings: [], moves: moved.problems };
  // 1. The scroll.
  if (r.scrollChildren.length !== before.scroll.length) p.scroll.push(`the scroll draws ${r.scrollChildren.length} children, not ${before.scroll.length}`);
  for (let i = 0; i < Math.max(r.scrollChildren.length, before.scroll.length); i++) {
    if (r.scrollChildren[i] !== before.scroll[i]) {
      p.scroll.push(`child ${i + 1} differs: now ${String(r.scrollChildren[i]).slice(0, 120)}, before ${String(before.scroll[i]).slice(0, 120)}`);
      break;
    }
  }
  // 2. Every other element.
  p.jsx.push(...listDiff('element', before.jsx, r.jsx));
  // 3. Functions and handlers.
  for (const [key, text] of Object.entries(before.functions)) {
    if (!(key in r.functions)) p.functions.push(`${key} is gone`);
    else if (r.functions[key] !== text) p.functions.push(`${key} changed`);
  }
  for (const key of Object.keys(r.functions)) if (!(key in before.functions)) p.functions.push(`${key} is new and is not a section component drawn in the scroll`);
  p.functions.push(...r.duplicates.map((d) => `defined more than once: ${d}`));
  if (!same(r.statements, before.statements)) p.statements.push(...listDiff('statement', before.statements, r.statements), ...(listDiff('s', before.statements, r.statements).length === 0 ? ['the statements are in another order'] : []));
  // 4. Styles.
  if (r.sheets !== 1) p.styles.push(`${r.sheets} StyleSheet.create calls in the parts (one expected)`);
  p.styles.push(...r.styleProblems);
  for (const [name, text] of Object.entries(before.styles)) {
    if (!(name in r.styles)) p.styles.push(`style ${name} is gone`);
    else if (r.styles[name] !== text) p.styles.push(`style ${name} changed: ${r.styles[name]}`);
  }
  for (const name of Object.keys(r.styles)) if (!(name in before.styles)) p.styles.push(`style ${name} is new`);
  // 5. Strings.
  p.strings.push(...listDiff('string', before.strings, r.strings));
  // 6. The wipe.
  if (r.wipeTakers !== before.wipeTakers || r.wipeTakers !== 1) p.wipe.push(`the wallet's wipe is taken ${r.wipeTakers} times in the parts (before: ${before.wipeTakers})`);
  // 7. Sections.
  for (const [name, s] of r.sections) {
    if (r.sectionUses.filter((x) => x === name).length !== 1) p.sections.push(`${name} is drawn ${r.sectionUses.filter((x) => x === name).length} times`);
    const fn = functionNode(s.def.node);
    const params = fn.parameters;
    let propNames = [];
    if (params.length === 1 && ts.isObjectBindingPattern(params[0].name)) {
      for (const el of params[0].name.elements) {
        if (el.propertyName || el.initializer || el.dotDotDotToken) p.sections.push(`${name}: the prop ${el.getText()} is renamed, defaulted or spread`);
        propNames.push(el.name.getText());
      }
    } else if (params.length !== 0) {
      p.sections.push(`${name} does not take its props as one destructured object`);
    }
    const opening = ts.isJsxSelfClosingElement(s.element) ? s.element : s.element.openingElement;
    const attrs = [];
    for (const a of opening.attributes.properties) {
      if (!ts.isJsxAttribute(a)) {
        p.sections.push(`${name} is handed a spread`);
        continue;
      }
      const value = a.initializer && ts.isJsxExpression(a.initializer) && a.initializer.expression ? a.initializer.expression.getText() : null;
      if (value !== a.name.getText()) p.sections.push(`${name} is handed ${a.getText()} (only x={x} is a move)`);
      attrs.push(a.name.getText());
    }
    if (!same([...attrs].sort(), [...propNames].sort())) p.sections.push(`${name} takes [${propNames.join(', ')}] and is handed [${attrs.join(', ')}]`);
    if (ts.isJsxElement(s.element)) p.sections.push(`${name} is drawn with children`);
    const statements = fn.body && ts.isBlock(fn.body) ? fn.body.statements.slice(0, -1) : [];
    for (const st of statements) if (!SECTION_PREAMBLE.test(norm(st.getText()))) p.sections.push(`${name} does more before its return: ${norm(st.getText()).slice(0, 100)}`);
    if (!s.returned) p.sections.push(`${name} returns nothing at the end of its body`);
  }
  // 8. Couplings.
  const screenFn = functionIn(q, r.parts, COMPONENT).node;
  const screenDeclares = (name) => {
    let found = 0;
    walk(screenFn, (n) => {
      if (ts.isVariableDeclaration(n)) {
        const names = ts.isIdentifier(n.name) ? [n.name.text] : [];
        if (ts.isArrayBindingPattern(n.name) || ts.isObjectBindingPattern(n.name)) {
          for (const el of n.name.elements) if (ts.isBindingElement(el) && ts.isIdentifier(el.name)) names.push(el.name.text);
        }
        if (names.includes(name)) found += 1;
      }
      return true;
    });
    return found;
  };
  for (const [state, readers] of COUPLINGS) {
    if (screenDeclares(state) !== 1) p.couplings.push(`${state} is declared ${screenDeclares(state)} times in ${COMPONENT} (once expected: the state stays the screen's)`);
    for (const reader of readers) {
      const s = r.sections.get(reader);
      if (!s) {
        p.couplings.push(`${reader} is not a section drawn in the scroll`);
        continue;
      }
      const opening = ts.isJsxSelfClosingElement(s.element) ? s.element : s.element.openingElement;
      const handed = opening.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText() === state && a.initializer && a.initializer.expression && a.initializer.expression.getText() === state);
      if (!handed) p.couplings.push(`${reader} is not handed ${state}`);
      let uses = 0;
      walk(s.returned ?? functionNode(s.def.node), (n) => {
        if (ts.isIdentifier(n) && n.text === state) uses += 1;
        return true;
      });
      if (uses === 0) p.couplings.push(`${reader} does not read ${state}`);
    }
  }
  return p;
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

const recordAt = process.argv.indexOf('--record');
if (recordAt >= 0) {
  const appFolder = resolve(process.argv[recordAt + 1] ?? '');
  const q = createSourceQuery({ root: appFolder });
  const r = readTree(q, null);
  if (r.sections.size !== 0) throw new Error('recording: the tree already has section components');
  writeFileSync(FIXTURE_FILE, `${JSON.stringify(recordOf(r), null, 1)}\n`);
  console.log(`recorded ${FIXTURE_FILE}: ${r.scrollChildren.length} children of the scroll, ${r.jsx.length} other elements, ${Object.keys(r.functions).length} functions, ${Object.keys(r.styles).length} styles, ${r.strings.length} strings`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

const before = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8'));
const RULES = {
  scroll: 'the scroll draws the same children in the same order, each new section\'s JSX standing where its element is',
  jsx: 'every other JSX element exists once, in the function of the same name, with the same attributes and children',
  functions: 'every function and handler from before exists once with its text from before; nothing new but the section components',
  statements: 'the route component\'s statements before its return are the ones from before, in the same order',
  styles: 'one stylesheet; every style from before exists once with the same properties (a step of the type scale read as the size or weight the type-scale list records before it, a moved size only where the list records the move with a row), and no style is new',
  strings: 'every string written in the screen is still written, as often as before (import paths aside)',
  wipe: 'the wallet\'s wipe is taken from useWallet() once in the screen\'s parts, as before',
  sections: 'each section is drawn once, as a plain element of the scroll, handed each value it reads as x={x}, and does nothing before its return but read the theme and the string accessor',
  couplings: 'the shared state stays the screen\'s and is handed to every section that reads it (COUPLINGS)',
  moves: 'each place listed in STRING_TABLE_MOVES is found once, its text before is in the record, and the entry it asks for shows what the removed constant showed in English and in Spanish',
};

console.log('check-settings-split: the screen after the split against the record from before');
const now = problemsOf(appSource, before);
for (const [rule, name] of Object.entries(RULES)) check(name, now[rule].length === 0, now[rule].slice(0, 6).join('; '));
const r = readTree(appSource, before);
check('the split happened: the scroll draws section components from files of their own', r.sections.size >= 20 &&
  [...r.sections.values()].every((s) => s.def.rel.startsWith('src/screens/settings/')), `${r.sections.size} sections`);
check('the record is the screen before the move: one scroll of 30 children, one wipe taker', before.scroll.length === 30 && before.wipeTakers === 1, `${before.scroll.length} children`);

console.log('check-settings-split: planted mutants');
const parts = (t) => screenParts(t, SCREEN);
const sectionFn = (t, name) => functionIn(t, parts(t), name).node;
const returned = (t, name) => returnedExpression(sectionFn(t, name));
const scrollOf = (t) => readTree(t, before).scroll;
const scrollElement = (t, tag) => scrollOf(t).children.find((c) => (ts.isJsxSelfClosingElement(c) ? c : ts.isJsxElement(c) ? c.openingElement : { tagName: { getText: () => '' } }).tagName.getText() === tag);
const caughtBy = (rule) => (t) => problemsOf(t, before)[rule].length > 0;
const firstChildElement = (e) => (ts.isJsxElement(e) ? e.children.filter((c) => isJsx(c)) : []);
const MUTANTS = [
  ['an element dropped from a section (Backup\'s first element)', 'scroll', [{ node: (t) => firstChildElement(returned(t, 'BackupSection'))[0], to: removed, what: "Backup's first element" }]],
  ['an element dropped from a row (EndpointRow)', 'jsx', [{
    node: (t) => {
      const e = returnedExpression(sectionFn(t, 'EndpointRow'));
      return firstChildElement(e)[0];
    },
    to: removed, what: "EndpointRow's first element",
  }]],
  ['two sections swapped in the scroll (Prices and Network endpoints)', 'scroll', [
    { node: (t) => scrollElement(t, 'PricesSection'), to: (_old, _n) => '<NetworkEndpointsSection onSectionLayout={onSectionLayout} endpoints={endpoints} accounts={accounts} reloadEndpoints={reloadEndpoints} />', what: 'the Prices element' },
    { node: (t) => scrollElement(t, 'NetworkEndpointsSection'), to: '<PricesSection showFiat={showFiat} setShowFiat={setShowFiat} priceConfig={priceConfig} reloadPriceConfig={reloadPriceConfig} />', what: 'the Network endpoints element' },
  ]],
  ['an attribute changed (the wipe button no longer drawn as destructive)', 'scroll', [{
    node: (t) => {
      let found = null;
      walk(returned(t, 'DangerZoneSection'), (n) => {
        if (!found && ts.isJsxAttribute(n) && n.name.getText() === 'variant') found = n.initializer;
        return !found;
      });
      return found;
    },
    to: '"primary"', what: 'the variant of the Danger zone button',
  }]],
  ['a style value changed', 'styles', [{
    node: (t) => {
      let found = null;
      for (const rel of parts(t)) {
        walk(t.parse(rel), (n) => {
          if (!found && ts.isCallExpression(n) && n.expression.getText() === 'StyleSheet.create') found = n.arguments[0].properties[0].initializer.properties[0].initializer;
          return !found;
        });
      }
      return found;
    },
    to: (old) => (old === '1' ? '2' : `${old} + 1`), what: 'the first value of the first style',
  }]],
  ['a section drawn under a condition it was not under (Prices)', 'scroll', [{ node: (t) => scrollElement(t, 'PricesSection'), to: (old) => `{showFiat ? ${old} : null}`, what: 'the Prices element' }]],
  ['a section drawn twice', 'scroll', [{ node: (t) => scrollElement(t, 'SwapsSection'), to: (old) => `${old}\n      ${old}`, what: 'the Swaps element' }]],
  ['a handler\'s body changed (the wipe step no longer hides the revealed phrase)', 'functions', [{
    node: (t) => {
      const fn = functionIn(t, parts(t), 'wipeNow').node;
      return fn.body.statements[0];
    },
    to: removed, what: 'the first statement of wipeNow',
  }]],
  ['a second taker of the wipe (in a section)', 'wipe', [{ node: (t) => sectionFn(t, 'AppsSection').body.statements[0], to: (old) => `const { wipe } = useWallet();\n  void wipe;\n  ${old}`, what: 'the first statement of AppsSection' }]],
  ['a string changed (the Danger zone)', 'strings', [{
    node: (t) => {
      let found = null;
      walk(returned(t, 'DangerZoneSection'), (n) => {
        if (!found && (ts.isStringLiteral(n))) found = n;
        return !found;
      });
      return found;
    },
    to: (old) => `${old.slice(0, -1)} again${old.slice(-1)}`, what: 'the first string of the Danger zone section',
  }]],
  ['a section that does more before its return', 'sections', [{ node: (t) => sectionFn(t, 'MultisigSection').body.statements[0], to: (old) => `const extra = 1;\n  ${old}`, what: 'the first statement of MultisigSection' }]],
  ['a section handed a value under another name', 'sections', [{
    node: (t) => scrollElement(t, 'ReadinessSection').attributes.properties[0].initializer,
    to: '{protectionView}', what: "Readiness's phraseState",
  }]],
];
for (const [name, rule, edits] of MUTANTS) check(`mutant caught (${rule}): ${name}`, ...mutantCaught(appSource, edits, caughtBy(rule)));

// The steps of the type scale in the stylesheet: each mutant must make the
// named rule report the problem the pattern describes.
const STYLES_FILE = 'src/screens/settings/styles.ts';
const caughtAs = (rule, pattern) => (t) => problemsOf(t, before)[rule].some((m) => pattern.test(m));
const STEP_MUTANTS = [
  ['a token at another step (the section title at title2)', 'styles', /settings\/styles\.ts styles\.sectionTitle names typeScale\.title2\.fontSize; the type-scale list says title3/,
    [[STYLES_FILE, '  sectionTitle: {\n    fontSize: typeScale.title3.fontSize,', '  sectionTitle: {\n    fontSize: typeScale.title2.fontSize,']]],
  ['a token at another step that draws the same size (the sub-title at bodyStrong, 16 like headline)', 'styles', /styles\.subTitle names typeScale\.bodyStrong\.fontSize; the type-scale list says headline/,
    [[STYLES_FILE, '  subTitle: {\n    fontSize: typeScale.headline.fontSize,', '  subTitle: {\n    fontSize: typeScale.bodyStrong.fontSize,']]],
  ['a weight token whose step draws another weight (the readiness chip\'s 700 named by caption, which has none)', 'styles', /styles\.readinessChipText is drawn at weight undefined by typeScale\.caption\.fontWeight; before it was 700/,
    [[STYLES_FILE, "  readinessChipText: {\n    fontSize: typeScale.caption.fontSize,\n    fontWeight: '700',", '  readinessChipText: {\n    fontSize: typeScale.caption.fontSize,\n    fontWeight: typeScale.caption.fontWeight,']]],
  ['a token in a style the type-scale list does not hold (the chip row\'s layout given a size)', 'styles', /styles\.choiceChips names typeScale\.body\.fontSize; the type-scale list has no such place/,
    [[STYLES_FILE, '  choiceChips: {\n', '  choiceChips: {\n    fontSize: typeScale.body.fontSize,\n']]],
  ['typeScale taken from another module', 'styles', /settings\/styles\.ts names typeScale, which it does not import from src\/theme-tokens\.ts/,
    [[STYLES_FILE, "import { typeScale } from '../../theme-tokens';", "import { typeScale } from '../../theme';"]]],
  ['a literal changed that the list does not cover (the text fields\' size written as 15)', 'styles', /style endpointInput changed: .*fontSize: 15/,
    [[STYLES_FILE, '    paddingHorizontal: 12,\n    fontSize: typeScale.body.fontSize,', '    paddingHorizontal: 12,\n    fontSize: 15,']]],
  ['a literal changed that the list does not cover (the hint\'s line height 19 to 20)', 'styles', /style hint changed: .*lineHeight: 20/,
    [[STYLES_FILE, '    fontSize: typeScale.footnote.fontSize,\n    lineHeight: 19,', '    fontSize: typeScale.footnote.fontSize,\n    lineHeight: 20,']]],
  ['a kept weight changed (the toggle label 600 to 700)', 'strings', /string (missing: 600|new: 700)/,
    [[STYLES_FILE, "  toggleLabel: {\n    fontSize: typeScale.body.fontSize,\n    fontWeight: '600',", "  toggleLabel: {\n    fontSize: typeScale.body.fontSize,\n    fontWeight: '700',"]]],
  ['…the same, seen by the styles rule', 'styles', /style toggleLabel changed: .*fontWeight: '700'/,
    [[STYLES_FILE, "  toggleLabel: {\n    fontSize: typeScale.body.fontSize,\n    fontWeight: '600',", "  toggleLabel: {\n    fontSize: typeScale.body.fontSize,\n    fontWeight: '700',"]]],
];
for (const [name, rule, pattern, edits] of STEP_MUTANTS) check(`mutant caught (${rule}): ${name}`, ...mutantCaught(appSource, edits, caughtAs(rule, pattern)));
// The list changed under the real tree: each must make rule 4 fail by name.
const listMutant = (name, pattern, change) => {
  const copy = JSON.parse(JSON.stringify(TYPE_SCALE_LIST));
  let found;
  try {
    if (change(copy) === false) {
      check(`mutant caught (styles): ${name}`, false, 'the mutant could not be built: its place is not in the type-scale list');
      return;
    }
    found = problemsOf(appSource, before, copy).styles;
  } catch (e) {
    check(`mutant caught (styles): ${name}`, false, `the mutant could not be built or the rule threw: ${e && e.message}`);
    return;
  }
  check(`mutant caught (styles): ${name}`, found.some((m) => pattern.test(m)), `expected ${pattern}; found ${JSON.stringify(found.slice(0, 4))}`);
};
const listed = (copy, place) => copy.places.find((p) => p.file === STYLES_FILE && p.place === place);
listMutant('a listed move taken out of the list (the text fields\' row removed)', /styles\.endpointInput is drawn at 15 by typeScale\.body\.fontSize, not at 14 as before, and the type-scale list records no move/, (c) => {
  const p = listed(c, 'styles.endpointInput');
  if (!p) return false;
  delete p.row;
});
listMutant('a listed move taken out of the list (the text fields\' place removed)', /styles\.endpointInput names typeScale\.body\.fontSize; the type-scale list has no such place/, (c) => {
  const i = c.places.findIndex((p) => p.file === STYLES_FILE && p.place === 'styles.endpointInput');
  if (i < 0) return false;
  c.places.splice(i, 1);
});
listMutant('a move the list does not record: a size before rewritten in the list (the hint 13 recorded as 12, so the step draws another size)', /styles\.hint is drawn at 13 by typeScale\.footnote\.fontSize, not at 12 as before/, (c) => {
  const p = listed(c, 'styles.hint');
  if (!p) return false;
  p.before.fontSize = 12;
});
listMutant('a place recorded at another step than the stylesheet names (the about line at footnote)', /styles\.about names typeScale\.caption\.fontSize; the type-scale list says footnote/, (c) => {
  const p = listed(c, 'styles.about');
  if (!p) return false;
  p.step = 'footnote';
});
{
  let found;
  try {
    found = problemsOf(appSource, before, TYPE_SCALE_LIST, { ...SCALE, body: { fontSize: 16 } }).styles;
  } catch (e) {
    found = [`the rule threw: ${e && e.message}`];
  }
  check('mutant caught (styles): a step of the scale changed under the stylesheet (body 15 to 16, which would draw the text fields at 16)',
    found.some((m) => /styles\.endpointInput is drawn at 16 by typeScale\.body\.fontSize, not at 14 as before/.test(m)), JSON.stringify(found.slice(0, 4)));
}
// Rule 9, the places asked of the string table: each mutant of the tree must
// make the named rule report it, and each mutant of the list, the record or
// the table must make rule 9 report the problem the pattern describes.
const CUSTOM = 'src/screens/settings/CustomNetworksSection.tsx';
const READ_ONLY_NOW = "<WarningBox>{t('settings.custom.readOnly')}</WarningBox>";
const SYMBOL_NOW = "{t('settings.custom.symbolNote')}";
const MOVE_MUTANTS = [
  ['a listed place showing another entry (the symbol note asks for the read-only sentence)', 'moves', /settings\.custom\.symbolNote'\)\} is found 0 times, not once/,
    [[CUSTOM, SYMBOL_NOW, "{t('settings.custom.readOnly')}"]]],
  ['…the same, seen by the elements rule', 'jsx', /element (missing|new): CustomNetworksSection/,
    [[CUSTOM, SYMBOL_NOW, "{t('settings.custom.readOnly')}"]]],
  ['a listed place drawn twice (the read-only warning)', 'moves', /readOnly'\)\}<\/WarningBox> is found 2 times, not once/,
    [[CUSTOM, READ_ONLY_NOW, `${READ_ONLY_NOW}\n          ${READ_ONLY_NOW}`]]],
  ['a place the list does not hold asked of the table (the Reset button\'s title)', 'jsx', /element (missing|new): CustomNetworksSection/,
    [[CUSTOM, 'title="Reset custom networks"', "title={t('settings.custom.reset')}"]]],
  ['…the same, seen by the strings rule', 'strings', /string missing: Reset custom networks/,
    [[CUSTOM, 'title="Reset custom networks"', "title={t('settings.custom.reset')}"]]],
  ['a statement added to the section that holds the listed places (a useI18n() call)', 'functions', /CustomNetworksSection changed/,
    [[CUSTOM, '  const theme = useTheme();\n  const fieldLabel = useFieldLabels();', '  const theme = useTheme();\n  useI18n();\n  const fieldLabel = useFieldLabels();']]],
];
for (const [name, rule, pattern, edits] of MOVE_MUTANTS) check(`mutant caught (${rule}): ${name}`, ...mutantCaught(appSource, edits, caughtAs(rule, pattern)));
const movesMutant = (name, pattern, change) => {
  const moves = JSON.parse(JSON.stringify(STRING_TABLE_MOVES));
  const record = JSON.parse(JSON.stringify(WALLET_WORDS_RECORD));
  let language = LANGUAGE;
  let found;
  try {
    const built = change({ moves, record });
    if (built === false) {
      check(`mutant caught (moves): ${name}`, false, 'the mutant could not be built: its place or constant is not listed');
      return;
    }
    if (built) language = built;
    found = problemsOf(appSource, before, TYPE_SCALE_LIST, SCALE, moves, record, language).moves;
  } catch (e) {
    check(`mutant caught (moves): ${name}`, false, `the mutant could not be built or the rule threw: ${e && e.message}`);
    return;
  }
  check(`mutant caught (moves): ${name}`, found.some((m) => pattern.test(m)), `expected ${pattern}; found ${JSON.stringify(found.slice(0, 4))}`);
};
const symbolMove = (moves) => moves.find((m) => m[3] === 'NATIVE_SYMBOL_NOTE');
movesMutant('the constant recorded with other English than the entry the place asks for', /the English entry of settings\.custom\.symbolNote is not the value recorded for NATIVE_SYMBOL_NOTE/, ({ record }) => {
  if (!record.constants.NATIVE_SYMBOL_NOTE) return false;
  record.constants.NATIVE_SYMBOL_NOTE.en += ' Check it twice.';
});
movesMutant('a place whose text before is not in the record (another constant named)', /the record holds no element with \{localize\(NATIVE_SYMBOL_HINT\)\}/, ({ moves }) => {
  const m = symbolMove(moves);
  if (!m) return false;
  m[2] = '{localize(NATIVE_SYMBOL_HINT)}';
});
movesMutant('a place listed against a constant recorded as another entry', /asks for settings\.custom\.symbolNote; CUSTOM_NETWORKS_READ_ONLY_MESSAGE was recorded as settings\.custom\.readOnly/, ({ moves }) => {
  const m = symbolMove(moves);
  if (!m) return false;
  m[3] = 'CUSTOM_NETWORKS_READ_ONLY_MESSAGE';
});
movesMutant('a constant the record of the wallet\'s words does not hold', /the record of the wallet's words has no constant NATIVE_SYMBOL_NOTE/, ({ record }) => {
  if (!record.constants.NATIVE_SYMBOL_NOTE) return false;
  delete record.constants.NATIVE_SYMBOL_NOTE;
});
movesMutant('the Spanish entry no longer what localize made of the constant', /the Spanish entry of settings\.custom\.symbolNote is not what localize made of NATIVE_SYMBOL_NOTE/, () => ({
  translateIn: (lang, id, params) => (lang === 'es' && id === 'settings.custom.symbolNote' ? 'Otra frase.' : LANGUAGE.translateIn(lang, id, params)),
  localizeIn: LANGUAGE.localizeIn,
}));

// Each coupling cut: the prop dropped from the first section that reads it.
for (const [state, readers] of COUPLINGS) {
  check(`mutant caught (couplings): ${state} no longer handed to ${readers[0]}`, ...mutantCaught(appSource, [{
    node: (t) => {
      const e = scrollElement(t, readers[0]);
      const opening = ts.isJsxSelfClosingElement(e) ? e : e.openingElement;
      return opening.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === state);
    },
    to: '', what: `the ${state} attribute of ${readers[0]}`,
  }], caughtBy('couplings')));
}

console.log(`\ncheck-settings-split: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
