// The source scan behind scripts/check-i18n-coverage.mjs (slice p29-K): it finds the user-facing English literals in
// app/src/screens and app/src/components that do not go through the string accessor (app/src/i18n/index.ts: t, tx,
// localize, and the <T> component). This file is a helper module, not a suite; scripts/ci/suites.mjs registers it as
// a helper.
//
// How a literal is judged. Every string literal, template literal and piece of JSX text that holds a run of at least
// two Latin letters is followed upwards through the expressions that only pass a value on (parentheses, the branches
// of a conditional, `+`, `??`, `||`, `&&`, template spans, `as` and `!`) to the first node that decides what happens
// to it:
//   - JSX text, or a JSX expression that is a child of an element: the text is shown. Inside <T> it goes through the
//     accessor. Inside a component that localizes its string child (WarningBox) it is translated when it is exactly
//     an English table entry.
//   - a JSX attribute whose name is one of TEXT_ATTRIBUTES: the text is shown or spoken. When the element is a
//     component that localizes that attribute (Button's title, label and hint, a local component whose body passes
//     the prop to localize), it is translated when it is exactly an English table entry.
//   - the argument of a call: t, tx, localize and their aliases are the accessor; Alert.alert and Alert.prompt show
//     their arguments; a state setter (a name of the form setXxx) stores text a screen renders; requireLocalAuth gives
//     the device prompt its title; a local function whose body localizes that parameter (Home's cardLink, the
//     fieldLabel of useFieldLabels) translates an English entry. Any other call is not judged.
//   - a property of an object literal whose name is one of TEXT_PROPERTIES (an Alert button's text, a share's title,
//     a list of chips with their labels): the text is shown.
//   - anything else (a variable, a comparison, a return value, a key, a style) is not judged.
// A bare identifier rendered as a JSX child or passed as a text attribute, whose value is a string constant exported
// by another module (`export const NAME = '…'`), is judged like the literal it names.
//
// What the scan cannot see (so a clean scan is not proof that every screen is in Spanish):
//   - sentences built inside functions and returned (a helper in the screen file, or a wallet or config module that
//     builds a sentence and returns it): a return value is not judged;
//   - text held in a local variable or constant of the screen file and rendered later, and an exported constant used
//     inside a template literal;
//   - the message of an error thrown with `new Error('…')` and later shown through `e.message`;
//   - text that reaches a screen through a prop of an unusual name not listed below, or through navigation params;
//   - files outside app/src/screens and app/src/components (App.tsx's header titles, src/components.tsx, src/ui);
//   - whether the Spanish is right: the scan only sees whether a text goes through the tables.

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import ts from 'typescript';

/** JSX attributes whose value is shown or spoken. `value` is judged except on a TextInput (where it is what was typed). */
export const TEXT_ATTRIBUTES = new Set([
  'title', 'label', 'placeholder', 'accessibilityLabel', 'accessibilityHint', 'sub', 'caption', 'rationale', 'shareTitle',
  'dialogTitle', 'submitLabel', 'saveLabel', 'text', 'memberNoun', 'sessionKeyHolder', 'message', 'subtitle', 'hint',
  'heading', 'description', 'value', 'detail', 'note', 'body', 'confirmLabel', 'cancelLabel', 'emptyText',
]);
/** Object-literal properties whose value is shown: Alert buttons, share options, chip lists, detail rows. */
export const TEXT_PROPERTIES = new Set(['text', 'title', 'message', 'label', 'detail', 'accessibilityLabel', 'accessibilityHint', 'hint', 'subtitle', 'body', 'dialogTitle', 'recipientLabel', 'alternateNote', 'unavailableMessage', 'caption', 'sub', 'note', 'heading', 'description']);
/** The accessor and its local aliases: a literal handed to one of these goes through the tables. */
const ACCESSOR_CALLS = new Set(['t', 'tx', 'localize', 'localized', 'localizeText', 'localizeIn', 'translateIn']);
/** Calls that show their string arguments as they are. */
const SHOWING_CALLS = new Set(['Alert.alert', 'Alert.prompt']);
/** Calls that give a device prompt its title. */
const PROMPT_CALLS = new Set(['requireLocalAuth']);
/** Shared components (src/ui, exported again by src/components.tsx) that localize these props; `children` means a string child. */
const SHARED_SINKS = {
  Button: new Set(['title', 'accessibilityLabel', 'accessibilityHint']),
  WarningBox: new Set(['children']),
  TestNetworksOnlyCard: new Set(['hint']),
};

const LETTERS = /[A-Za-z]{2,}/;

function collapseJsx(raw) {
  const lines = raw.split(/\r\n|\n|\r/);
  let last = 0;
  for (let i = 0; i < lines.length; i++) if (/[^ \t]/.test(lines[i])) last = i;
  let str = '';
  for (let i = 0; i < lines.length; i++) {
    let x = lines[i].replace(/\t/g, ' ');
    if (i !== 0) x = x.replace(/^[ ]+/, '');
    if (i !== lines.length - 1) x = x.replace(/[ ]+$/, '');
    if (x) { if (i !== last) x += ' '; str += x; }
  }
  return str.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}

const isTransparent = (p, child) =>
  ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p) || ts.isTemplateSpan(p) || ts.isTemplateExpression(p) ||
  (ts.isConditionalExpression(p) && child !== p.condition) ||
  (ts.isBinaryExpression(p) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(p.operatorToken.kind) &&
    !(p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && child === p.left));

/**
 * A template whose only other parts are a chip or link decoration (`${chosen ? '✓ ' : ''}${label}`, `${label} ↗`):
 * localize() keeps the decoration and translates the rest, so the literal still reaches a sink whole.
 */
function decorationOnly(tpl, span) {
  const deco = (s) => /^\s*[↗✓]?\s*$/.test(s);
  if (!deco(tpl.head.text)) return false;
  return tpl.templateSpans.every((sp) => deco(sp.literal.text) && (sp === span || (ts.isConditionalExpression(sp.expression) &&
    [sp.expression.whenTrue, sp.expression.whenFalse].every((b) => (ts.isStringLiteral(b) || ts.isNoSubstitutionTemplateLiteral(b)) && deco(b.text)))));
}

const calleeName = (call, sf) => call.expression.getText(sf).replace(/\s+/g, '');

/** The local functions of a file whose body localizes a parameter: name → Set of parameter names / indexes localized. */
function localizingFunctions(sf) {
  const out = new Map();
  const consider = (name, params, body) => {
    if (!body || !params) return;
    const text = body.getText(sf);
    const names = new Set();
    params.forEach((p, i) => {
      const bind = (id, key) => {
        // Localized in the body, or handed on unchanged to Button's localized props or as WarningBox's child.
        if (new RegExp(`\\b(?:localize|localized|localizeText)\\(${id}\\)|\\blocalizeIn\\(language, ${id}\\)`).test(text) ||
          new RegExp(`<Button\\b[^<]*?\\b(?:title|accessibilityLabel|accessibilityHint)=\\{${id}\\}`).test(text) ||
          new RegExp(`<WarningBox\\b[^<]*?>\\s*\\{${id}\\}\\s*</WarningBox>`).test(text)) names.add(key);
      };
      if (ts.isIdentifier(p.name)) bind(p.name.text, i);
      else if (ts.isObjectBindingPattern(p.name)) for (const el of p.name.elements) {
        const prop = el.propertyName ? el.propertyName.getText(sf) : el.name.getText(sf);
        if (ts.isIdentifier(el.name)) bind(el.name.text, prop);
      }
    });
    if (names.size) out.set(name, names);
  };
  (function visit(n) {
    if (ts.isFunctionDeclaration(n) && n.name) consider(n.name.text, n.parameters, n.body);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer)))
      consider(n.name.text, n.initializer.parameters, n.initializer.body);
    // const fieldLabel = useFieldLabels(): its 2nd and 3rd arguments are localized (src/ui/field-labels.tsx useFieldLabels).
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isCallExpression(n.initializer) && n.initializer.expression.getText(sf) === 'useFieldLabels')
      out.set(n.name.text, new Set([1, 2]));
    ts.forEachChild(n, visit);
  })(sf);
  return out;
}

/** String constants a file imports: local name → { text, from }. */
function importedConstants(sf, absFile, cache) {
  const out = new Map();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause?.namedBindings || !ts.isNamedImports(st.importClause.namedBindings)) continue;
    const spec = st.moduleSpecifier.text;
    if (!spec.startsWith('.')) continue;
    const base = join(dirname(absFile), spec);
    const target = [base, `${base}.ts`, `${base}.tsx`].find((p) => /\.tsx?$/.test(p) && existsSync(p) && statSync(p).isFile());
    if (!target || /\/i18n\//.test(target)) continue;
    let consts = cache.get(target);
    if (!consts) {
      consts = new Map();
      const msf = ts.createSourceFile(target, readFileSync(target, 'utf8'), ts.ScriptTarget.Latest, true, target.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const strValue = (e) => {
        if (!e) return null;
        if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
        if (ts.isParenthesizedExpression(e)) return strValue(e.expression);
        if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
          const a = strValue(e.left);
          const b = strValue(e.right);
          return a !== null && b !== null ? a + b : null;
        }
        return null;
      };
      for (const s of msf.statements) {
        if (!ts.isVariableStatement(s) || !s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
        for (const d of s.declarationList.declarations) {
          const v = ts.isIdentifier(d.name) ? strValue(d.initializer) : null;
          if (v !== null) consts.set(d.name.text, { text: v, line: msf.getLineAndCharacterOfPosition(d.getStart(msf)).line + 1 });
        }
      }
      cache.set(target, consts);
    }
    for (const el of st.importClause.namedBindings.elements) {
      const exported = (el.propertyName ?? el.name).text;
      if (consts.has(exported)) out.set(el.name.text, { ...consts.get(exported), from: target });
    }
  }
  return out;
}

/**
 * Scans one file. `isEntry(text)` says whether a text is exactly an English table entry (or a decorated one),
 * which a localizing sink translates. Returns the findings: { file, line, text, kind, where }.
 */
/** The localizing functions of the files a file imports from (relative imports only): local name → its localized params. */
function importedSinks(sf, absFile, cache) {
  const out = new Map();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause?.namedBindings || !ts.isNamedImports(st.importClause.namedBindings)) continue;
    const spec = st.moduleSpecifier.text;
    if (!spec.startsWith('.')) continue;
    const base = join(dirname(absFile), spec);
    const target = [base, `${base}.ts`, `${base}.tsx`].find((p) => /\.tsx?$/.test(p) && existsSync(p) && statSync(p).isFile());
    if (!target || /\/i18n\//.test(target)) continue;
    let sinks = cache.get(`sinks:${target}`);
    if (!sinks) {
      const msf = ts.createSourceFile(target, readFileSync(target, 'utf8'), ts.ScriptTarget.Latest, true, target.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      sinks = localizingFunctions(msf);
      cache.set(`sinks:${target}`, sinks);
    }
    for (const el of st.importClause.namedBindings.elements) {
      const exported = (el.propertyName ?? el.name).text;
      if (sinks.has(exported)) out.set(el.name.text, sinks.get(exported));
    }
  }
  return out;
}

export function scanSource(file, src, isEntry, { absFile, constCache = new Map() } = {}) {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const localSinks = localizingFunctions(sf);
  const consts = absFile ? importedConstants(sf, absFile, constCache) : new Map();
  const imported = absFile ? importedSinks(sf, absFile, constCache) : new Map();
  const findings = [];
  const lineOf = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const tagOf = (el) => (ts.isJsxElement(el) ? el.openingElement : el).tagName.getText(sf);
  const sinkProps = (tag) => SHARED_SINKS[tag] ?? localSinks.get(tag) ?? imported.get(tag) ?? null;
  // A state variable whose every shown use is localized: its setter is a localizing sink. A variable counts when the
  // file hands it to the accessor (localize(x)) or to a localizing prop or child of a component.
  const localizedVars = new Set();
  (function visit(n) {
    if (ts.isCallExpression(n) && ACCESSOR_CALLS.has(calleeName(n, sf).replace(/^.*\./, '')) && n.arguments[0] && ts.isIdentifier(n.arguments[0])) localizedVars.add(n.arguments[0].text);
    if (ts.isJsxAttribute(n) && n.initializer && ts.isJsxExpression(n.initializer) && n.initializer.expression && ts.isIdentifier(n.initializer.expression)) {
      const sinks = sinkProps(n.parent.parent.tagName.getText(sf));
      if (sinks?.has(n.name.getText(sf))) localizedVars.add(n.initializer.expression.text);
    }
    if (ts.isJsxExpression(n) && n.expression && ts.isIdentifier(n.expression) && ts.isJsxElement(n.parent) && sinkProps(tagOf(n.parent))?.has('children')) localizedVars.add(n.expression.text);
    ts.forEachChild(n, visit);
  })(sf);
  const setterLocalizes = (name) => localizedVars.has(name.slice(3, 4).toLowerCase() + name.slice(4));

  /** Judges a string-like node with text `text`; `node` is the node to walk up from. */
  function judge(node, text, kind) {
    if (!LETTERS.test(text)) return;
    let child = node;
    let p = node.parent;
    let wholeLiteral = true; // the literal reaches the deciding node unchanged (no concatenation or template around it)
    while (p && isTransparent(p, child)) {
      if (ts.isTemplateExpression(p) && !decorationOnly(p, child)) wholeLiteral = false;
      if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.PlusToken) wholeLiteral = false;
      child = p;
      p = p.parent;
    }
    if (!p) return;
    // `sink`: the deciding node translates an English entry by itself, so adding the entry is the whole fix.
    const report = (where, sink = false) => findings.push({ file, line: lineOf(node), text, kind, where, sink, whole: wholeLiteral, start: node.getStart(sf), end: node.getEnd(), parentKind: ts.SyntaxKind[node.parent.kind] });
    // A JSX child (text or an expression container that is a child of an element).
    if (ts.isJsxExpression(p)) {
      const holder = p.parent;
      if (ts.isJsxAttribute(holder)) return judgeAttribute(holder, wholeLiteral, report, text);
      if (ts.isJsxElement(holder) || ts.isJsxFragment(holder)) return judgeChild(holder, wholeLiteral, report, text);
      return;
    }
    if (ts.isJsxElement(p) || ts.isJsxFragment(p)) return judgeChild(p, wholeLiteral, report, text);
    if (ts.isJsxAttribute(p)) return judgeAttribute(p, wholeLiteral, report, text);
    if (ts.isCallExpression(p) && child !== p.expression) {
      const name = calleeName(p, sf);
      const short = name.replace(/^.*\./, '');
      if (ACCESSOR_CALLS.has(name) || ACCESSOR_CALLS.has(short)) return;
      if (SHOWING_CALLS.has(name)) return report('Alert');
      if (PROMPT_CALLS.has(name)) return report('device prompt');
      const idx = p.arguments.indexOf(child);
      const local = localSinks.get(name);
      if (local && local.has(idx)) return wholeLiteral && isEntry(text) ? undefined : report(`${name}()`, true);
      if (/^set[A-Z][A-Za-z]*$/.test(name) && /\s/.test(text)) return setterLocalizes(name) && wholeLiteral && isEntry(text) ? undefined : report(`${name}()`, setterLocalizes(name));
      return;
    }
    if (ts.isPropertyAssignment(p) && child === p.initializer) {
      const key = p.name.getText(sf).replace(/^['"]|['"]$/g, '');
      if (TEXT_PROPERTIES.has(key) && (/\s/.test(text) || /^[A-Z]/.test(text))) report(`{ ${key} }`);
    }
  }
  function judgeChild(el, wholeLiteral, report, text) {
    const tag = tagOf(el);
    if (tag === 'T') return;
    const sinks = sinkProps(tag);
    if (sinks?.has('children') && wholeLiteral && isEntry(text)) return;
    report(`<${tag}> text`, Boolean(sinks?.has('children')));
  }
  function judgeAttribute(attr, wholeLiteral, report, text) {
    const name = attr.name.getText(sf);
    if (!TEXT_ATTRIBUTES.has(name)) return;
    const opening = attr.parent.parent;
    const tag = opening.tagName.getText(sf);
    if (name === 'value' && tag === 'TextInput') return;
    const sinks = sinkProps(tag);
    if (sinks?.has(name) && wholeLiteral && isEntry(text)) return;
    report(`<${tag} ${name}>`, Boolean(sinks?.has(name)));
  }

  (function visit(n) {
    if (ts.isJsxText(n)) {
      const c = collapseJsx(n.text).trim();
      if (c) judge(n, c, 'jsx-text');
    } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      // Not an import path, a property name, a JSX attribute's own name, or a type.
      const p = n.parent;
      if (!(ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p) || (ts.isPropertyAssignment(p) && p.name === n) || ts.isElementAccessExpression(p)))
        judge(n, n.text, 'literal');
    } else if (ts.isTemplateExpression(n)) {
      const text = n.getText(sf).slice(1, -1);
      const staticText = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' ');
      if (LETTERS.test(staticText)) judge(n, text, 'template');
      // The spans' own expressions are visited below (a nested literal is judged on its own).
    } else if (ts.isIdentifier(n) && consts.has(n.text)) {
      const p = n.parent;
      const shown = (ts.isJsxExpression(p) && (ts.isJsxElement(p.parent) || ts.isJsxFragment(p.parent) || ts.isJsxAttribute(p.parent))) ||
        (ts.isConditionalExpression(p) && p.condition !== n && ts.isJsxExpression(p.parent));
      if (shown) judge(n, consts.get(n.text).text, 'constant');
    }
    ts.forEachChild(n, visit);
  })(sf);
  return findings;
}

/**
 * The files the standing check scans: every .ts / .tsx file under src/screens
 * and src/components, in their folders too (a screen split into parts keeps
 * them in src/screens/<name>/). A folder's own files come first, sorted, then
 * each of its folders, sorted.
 */
export function coverageFiles(app) {
  const out = [];
  const visit = (d) => {
    const names = readdirSync(join(app, d)).sort();
    for (const name of names) if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts') && statSync(join(app, d, name)).isFile()) out.push(join(d, name));
    for (const name of names) if (statSync(join(app, d, name)).isDirectory()) visit(join(d, name));
  };
  for (const d of ['src/screens', 'src/components']) visit(d);
  return out;
}

export function scanApp(app, isEntry, override = {}) {
  const constCache = new Map();
  return coverageFiles(app).flatMap((f) => {
    const src = override[f] ?? readFileSync(join(app, f), 'utf8');
    return scanSource(f, src, isEntry, { absFile: join(app, f), constCache });
  });
}

export { relative };
