// Entirely OFFLINE: the shared Screen and Card pieces (app/src/ui/Screen.tsx,
// Card.tsx and their pure style functions in screen-style.ts and
// card-style.ts), and every screen whose content container or cards they
// draw, held to the record of those sites as last reviewed.
//
// Before the pieces, each screen wrote its own `content` (or `list`) style for
// its scroll view's content container and its own `card` style for its cards,
// in its stylesheet. A screen that uses the pieces now passes the same
// numbers (or the token whose value is that number) to Screen or Card, or to
// screenContentStyle / cardStyle, and nothing a user sees is meant to change.
// Node cannot render a screen, so this suite shows it in three parts:
//
//   1. The pure functions, loaded under Node: each property of a layout
//      becomes the style property of the same name with the same value, a
//      card has a one-point border, and nothing else is set.
//   2. The components, compiled with the app's TypeScript and called with
//      React Native (and the app's ScrollView) replaced by stand-ins, as
//      check-ui-text does for Text: Screen draws exactly one of the app's
//      ScrollViews and Card exactly one View, each with the layout's style
//      first and the caller's style after it, every other prop passed on
//      unchanged and nothing added.
//   3. The sites. Every element whose content container or style is a
//      stylesheet entry named `content`, `list` or `card`, or is drawn by
//      Screen, Card, screenContentStyle or cardStyle, is found in every file
//      under src (src/ui aside, where the pieces themselves are), and compared,
//      file by file and in source order, with the record of the same sites
//      as last reviewed (fixtures/ui-containers-before.json): after a Screen
//      or Card is
//      expanded through the compiled component, it is the same kind of
//      element, in the function of the same name, with the same attributes
//      and spreads (as source text), the same children (as source text), and
//      a style that resolves to the same values key for key. Styles are
//      resolved by reading the source: numbers and strings as written, a
//      stylesheet entry as its value, a const as its initializer (also one
//      imported from another file), a token of src/theme-tokens.ts as the
//      module's value as loaded, a call of screenContentStyle or cardStyle by
//      calling the function as loaded, and anything else (a colour of the
//      theme, a condition) as its source text, which must then be the same
//      text as in the record.
//
// Each rule is shown to catch planted mutants: of the functions, of the
// components, of the screens (an overlay of the tree; no file is written) and
// of the tokens. A mutant that cannot be built is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-ui-containers.mjs
//
// The record. It was first taken from the tree before the pieces existed
// (with a `--record <app folder>` mode, which read a tree without the pieces
// and has no use on a tree that has them; it is in the history of this file,
// at the commit that added the pieces). Since then it holds the sites as last
// reviewed, and a change to a site is accepted by bringing the record up to
// date from the current tree:
//
//   node scripts/check-ui-containers.mjs --update-record
//
// which reads the sites exactly as the comparison does and prints every
// difference from the record, one line per site and per kind of difference,
// sorted by file, kind and place: its children; its attributes or spreads;
// the kind of element or the function it sits in; its style (each key with
// the old and the new value); a site added; a site gone. When nothing
// differs it says so and writes nothing. Alone, it writes the record only
// when the children of sites are all that differ, the change that most edits
// of a screen make. Every other kind of difference must be accepted by a
// flag of its own, so that a change of spacing, of a property of the scroll
// view or of the sites themselves cannot be accepted along with a change of
// children without being named:
//
//   --accept-style-changes        a style value of a site
//   --accept-attribute-changes    an attribute or spread of a site
//   --accept-element-changes      the kind of element or the function it sits in
//   --accept-sites-added-or-gone  a site added or a site gone
//
// An attribute is any property written on the element, including content
// handed to it as a property: an edit inside Home's list header changes the
// FlatList's ListHeaderComponent, so it needs --accept-attribute-changes. An
// attribute longer than 160 characters is printed as the length and SHA-256
// of each side and the stretch that differs, with 40 characters of context.
// A flag that is not one of these is refused (exit 1) before anything is
// read; a refusal also exits 1, and a write or "nothing differs" exits 0.
// A site whose Screen or Card cannot be read through the compiled component
// is never written. The printed list is what a review reads. This suite's
// own checks of the command line point it at a copy of the record through
// the environment variable CHECK_UI_CONTAINERS_RECORD_FILE.

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { APP_ROOT, appSource } from './source-query.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'ui-containers-before.json');
const json = (v) => JSON.stringify(v);

const TOKENS_REL = 'src/theme-tokens.ts';
const SCREEN_REL = 'src/ui/Screen.tsx';
const CARD_REL = 'src/ui/Card.tsx';
const SCREEN_STYLE_REL = 'src/ui/screen-style.ts';
const CARD_STYLE_REL = 'src/ui/card-style.ts';
const SCROLL_REL = 'src/components/ScrollView.tsx';
/** The pure functions a site may call, by '<file>#<name>'. */
const PIECE_FUNCTIONS = { [`${SCREEN_STYLE_REL}#screenContentStyle`]: 'screenContentStyle', [`${CARD_STYLE_REL}#cardStyle`]: 'cardStyle' };
/** The components, by '<file>#<name>', and the kind of site each draws. */
const PIECE_COMPONENTS = { [`${SCREEN_REL}#Screen`]: 'container', [`${CARD_REL}#Card`]: 'card' };
/** The stylesheet entries that make a site, by the kind of site. */
const CONTAINER_ENTRIES = ['content', 'list'];
const CARD_ENTRIES = ['card'];

// ---------------------------------------------------------------------------
// Reading a style from the source
// ---------------------------------------------------------------------------

/** A value the reading cannot know (a colour of the theme, a condition): its normalized source text. */
const OPAQUE = '@expr';
const isOpaque = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 1 && Object.hasOwn(v, OPAQUE);
/** The stylesheet an object was read from ('<file>#<name>'), for objects that are stylesheets. */
const SHEETS = new WeakMap();

function strip(node) {
  let n = node;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertionExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
  return n;
}

function isStyleSheetCreate(node) {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'StyleSheet' && node.expression.name.text === 'create' && node.arguments.length === 1;
}

const isConstStatement = (st) => ts.isVariableStatement(st) && (st.declarationList.flags & ts.NodeFlags.Const) !== 0;
const hasExport = (st) => Boolean(ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));

/** The `const name = …` declaration visible at `node`: in an enclosing block or function body, else at the top of the file. */
function localConst(node, name) {
  for (let p = node.parent; p; p = p.parent) {
    if (!(ts.isBlock(p) || ts.isSourceFile(p))) continue;
    for (const st of p.statements) {
      if (!isConstStatement(st)) continue;
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return d;
    }
  }
  return null;
}

/** The const a file exports as `name` ({ rel, decl }), also through `export { a as name }` and `export { name } from './x'`; or null. */
function exportedConst(q, rel, name, seen = new Set()) {
  const key = `${rel}#${name}`;
  if (seen.has(key)) return null;
  seen.add(key);
  for (const st of q.parse(rel).statements) {
    if (isConstStatement(st) && hasExport(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return { rel, decl: d };
    }
    if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) {
        if (el.name.text !== name) continue;
        const local = (el.propertyName ?? el.name).text;
        if (st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier)) {
          const target = q.resolveModule(rel, st.moduleSpecifier.text);
          return target === null ? null : exportedConst(q, target, local, seen);
        }
        const d = localConst(q.parse(rel).statements[0] ?? q.parse(rel), local);
        if (d) return { rel, decl: d };
        return importedConst(q, rel, local, seen);
      }
    }
  }
  return null;
}

/** What a name `rel` imports is: { tokens: '<name>' } for src/theme-tokens.ts, { rel, decl } for a const of another file, or null. */
function importedConst(q, rel, local, seen = new Set()) {
  const imp = q.imports(rel).find((i) => i.local === local && !i.typeOnly);
  if (!imp || !imp.module.startsWith('.')) return null;
  const target = q.resolveModule(rel, imp.module);
  if (target === null) return null;
  if (target === TOKENS_REL) return { tokens: imp.imported };
  return exportedConst(q, target, imp.imported, seen);
}

/** '<file>#<exported name>' of an imported local name, or null. */
function importTarget(q, rel, local) {
  const imp = q.imports(rel).find((i) => i.local === local && !i.typeOnly);
  if (!imp) return null;
  if (!imp.module.startsWith('.')) return `${imp.module}#${imp.imported}`;
  const target = q.resolveModule(rel, imp.module);
  return target === null ? null : `${target}#${imp.imported}`;
}

/**
 * A reading context: the source query, the tokens module as loaded, the pure
 * functions as loaded, a
 * cache of declarations already read, and `touched`, which collects what a
 * reading went through ('entry:<name>' for a stylesheet entry, 'call:<name>'
 * for a piece's function, 'token' for a token).
 */
function makeContext(q, tokens, fns) {
  return { q, tokens, fns, cache: new Map(), touched: new Set() };
}

/** The value of the const declaration `decl` of file `rel` (a stylesheet's value marked as one). */
function declValue(ctx, rel, decl, seen) {
  const cached = ctx.cache.get(decl);
  if (cached) {
    for (const t of cached.touched) ctx.touched.add(t);
    return cached.value;
  }
  if (seen.has(decl)) return { [OPAQUE]: `(cycle at ${decl.name.getText()})` };
  const next = new Set(seen).add(decl);
  const init = strip(decl.initializer);
  // What reading the declaration goes through is kept with its value, so a
  // second reading of the same declaration reports it too.
  const outer = ctx.touched;
  ctx.touched = new Set();
  let value;
  try {
    if (isStyleSheetCreate(init)) {
      value = valueOf(ctx, rel, init.arguments[0], next);
      if (value && typeof value === 'object') SHEETS.set(value, `${rel}#${decl.name.getText()}`);
    } else {
      value = valueOf(ctx, rel, init, next);
    }
  } finally {
    const mine = ctx.touched;
    ctx.touched = outer;
    for (const t of mine) outer.add(t);
    if (value !== undefined || !ctx.cache.has(decl)) ctx.cache.set(decl, { value, touched: mine });
  }
  return value;
}

/** The value a name stands for at `node` in `rel`. */
function nameValue(ctx, rel, node, seen) {
  const name = node.text;
  if (name === 'undefined') return undefined;
  const local = localConst(node, name);
  if (local) return declValue(ctx, rel, local, seen);
  const found = importedConst(ctx.q, rel, name);
  if (found && found.tokens !== undefined) {
    ctx.touched.add('token');
    return Object.hasOwn(ctx.tokens, found.tokens) ? ctx.tokens[found.tokens] : { [OPAQUE]: `(no token ${found.tokens})` };
  }
  if (found) return declValue(ctx, found.rel, found.decl, seen);
  return { [OPAQUE]: ctx.q.normalized(node) };
}

/**
 * The value of an expression of file `rel`, as far as the source tells it:
 * literals, arrays and objects as themselves, names and members through the
 * consts and stylesheets they name, tokens as loaded, a call of a piece's
 * function by calling it, and anything else as { '@expr': its text }.
 */
function valueOf(ctx, rel, node, seen = new Set()) {
  const n = strip(node);
  if (ts.isNumericLiteral(n)) return Number(n.text);
  if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(n.operand)) return -Number(n.operand.text);
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (n.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (n.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (n.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isArrayLiteralExpression(n)) {
    return n.elements.map((e) => (ts.isSpreadElement(e) ? { [OPAQUE]: ctx.q.normalized(e) } : valueOf(ctx, rel, e, seen)));
  }
  if (ts.isObjectLiteralExpression(n)) {
    const out = {};
    for (const p of n.properties) {
      if (ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name)) out[p.name.text] = valueOf(ctx, rel, p.initializer, seen);
      else if (ts.isShorthandPropertyAssignment(p)) out[p.name.text] = nameValue(ctx, rel, p.name, seen);
      else if (ts.isSpreadAssignment(p)) {
        const v = valueOf(ctx, rel, p.expression, seen);
        if (v && typeof v === 'object' && !Array.isArray(v) && !isOpaque(v)) Object.assign(out, v);
        else out[`...${ctx.q.normalized(p.expression)}`] = { [OPAQUE]: ctx.q.normalized(p.expression) };
      } else return { [OPAQUE]: ctx.q.normalized(n) };
    }
    return out;
  }
  if (ts.isIdentifier(n)) return nameValue(ctx, rel, n, seen);
  if (ts.isPropertyAccessExpression(n)) {
    const base = valueOf(ctx, rel, n.expression, seen);
    const member = n.name.text;
    if (base && typeof base === 'object' && !Array.isArray(base) && !isOpaque(base)) {
      if (SHEETS.has(base)) ctx.touched.add(`entry:${member}`);
      if (Object.hasOwn(base, member)) return base[member];
    }
    return { [OPAQUE]: ctx.q.normalized(n) };
  }
  if (ts.isCallExpression(n) && ts.isIdentifier(strip(n.expression))) {
    const target = importTarget(ctx.q, rel, strip(n.expression).text);
    const fn = target === null ? undefined : PIECE_FUNCTIONS[target];
    if (fn !== undefined) {
      ctx.touched.add(`call:${fn}`);
      const args = n.arguments.map((a) => valueOf(ctx, rel, a, seen));
      if (args.some(isOpaque)) return { [OPAQUE]: ctx.q.normalized(n) };
      return ctx.fns[fn](...args);
    }
  }
  return { [OPAQUE]: ctx.q.normalized(n) };
}

/**
 * A style value as React Native flattens it (arrays in order, later keys
 * winning, false, null and undefined skipped), kept as a list of segments: a
 * run of known objects merged into one, with its keys sorted, and each value
 * the reading cannot know as a segment of its own, so that its place among
 * the others is kept.
 */
function flatten(style) {
  const segments = [];
  const add = (v) => {
    if (v === null || v === undefined || v === false) return;
    if (Array.isArray(v)) {
      for (const x of v) add(x);
      return;
    }
    if (isOpaque(v) || typeof v !== 'object') {
      segments.push({ unknown: isOpaque(v) ? v[OPAQUE] : json(v) });
      return;
    }
    const last = segments[segments.length - 1];
    if (last && last.known) Object.assign(last.known, v);
    else segments.push({ known: { ...v } });
  };
  add(style);
  return segments.map((s) => (s.known ? { known: Object.fromEntries(Object.entries(s.known).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) } : s));
}

// ---------------------------------------------------------------------------
// Finding the sites
// ---------------------------------------------------------------------------

/** The names of the functions around a node, outermost first, joined by '/'. */
function withinOf(node) {
  const names = [];
  for (let p = node.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) names.unshift(p.name.getText());
    else if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p))) {
      let d = p.parent;
      while (d && ts.isCallExpression(d)) d = d.parent;
      if (d && ts.isVariableDeclaration(d) && ts.isIdentifier(d.name)) names.unshift(d.name.text);
    }
  }
  return names.join('/');
}

/**
 * The children of a JSX element: their source text with each run of white
 * space read as one space, and with the opening and closing tags of every
 * site inside them written as `<@container>` or `<@card>` (each such site is
 * compared on its own), kept as its length and SHA-256 so that the record
 * stays small; '' for a self-closing element. `sites` are the site records
 * of the file ({ kind, opening }).
 */
function childTextOf(opening, sites) {
  const element = opening.parent;
  if (!ts.isJsxElement(element) || element.openingElement !== opening) return '';
  const from = element.openingElement.getEnd();
  const to = element.closingElement.getStart();
  const cuts = [];
  for (const s of sites) {
    const o = s.opening;
    if (o.getStart() < from || o.getEnd() > to) continue;
    cuts.push([o.getStart(), o.getEnd(), `<@${s.kind}>`]);
    if (ts.isJsxOpeningElement(o)) cuts.push([o.parent.closingElement.getStart(), o.parent.closingElement.getEnd(), `</@${s.kind}>`]);
  }
  cuts.sort((a, b) => b[0] - a[0]);
  let text = opening.getSourceFile().text.slice(from, to);
  for (const [a, b, put] of cuts) text = text.slice(0, a - from) + put + text.slice(b - from);
  text = text.replace(/\s+/g, ' ').trim();
  return text === '' ? '' : `${text.length} chars, sha256 ${createHash('sha256').update(text).digest('hex')}`;
}

/** The attributes of an opening element: { attributes: name -> source text, spreads: [text], nodes: name -> expression node }. */
function attributesOf(q, opening) {
  const attributes = {};
  const nodes = {};
  const spreads = [];
  for (const a of opening.attributes.properties) {
    if (ts.isJsxSpreadAttribute(a)) {
      spreads.push(q.normalized(a.expression));
      continue;
    }
    const name = a.name.getText();
    const init = a.initializer;
    if (!init) attributes[name] = 'true';
    else if (ts.isStringLiteral(init)) attributes[name] = json(init.text);
    else if (ts.isJsxExpression(init)) {
      attributes[name] = init.expression ? `{${q.normalized(init.expression)}}` : '{}';
      if (init.expression) nodes[name] = init.expression;
    } else attributes[name] = q.normalized(init);
  }
  return { attributes, spreads, nodes };
}

/**
 * The sites of one file, in source order: { kind: 'container' | 'card',
 * opening, piece (true for <Screen> or <Card>), styled (the attribute that
 * holds the style, for an element that is not a piece) }.
 */
function sitesOf(ctx, rel) {
  const sites = [];
  const visit = (n) => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = n.tagName.getText();
      const pieceKind = ts.isIdentifier(n.tagName) ? PIECE_COMPONENTS[importTarget(ctx.q, rel, tag) ?? ''] : undefined;
      if (pieceKind !== undefined) sites.push({ kind: pieceKind, opening: n, piece: true, styled: null });
      else {
        const { nodes } = attributesOf(ctx.q, n);
        for (const styled of ['contentContainerStyle', 'style']) {
          if (!nodes[styled]) continue;
          ctx.touched = new Set();
          valueOf(ctx, rel, nodes[styled]);
          const t = ctx.touched;
          if (CONTAINER_ENTRIES.some((e) => t.has(`entry:${e}`)) || t.has('call:screenContentStyle')) {
            sites.push({ kind: 'container', opening: n, piece: false, styled });
            break;
          }
          if (CARD_ENTRIES.some((e) => t.has(`entry:${e}`)) || t.has('call:cardStyle')) {
            sites.push({ kind: 'card', opening: n, piece: false, styled });
            break;
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(ctx.q.parse(rel));
  return sites;
}

/** The files whose sites are read: every source file under src except the pieces' own folder. */
const siteFiles = (q) => q.scanTree('src').filter((rel) => !rel.startsWith('src/ui/'));

/** The record of a site drawn by an element that is not a piece: what React Native gets. */
function plainRecord(ctx, rel, site, sites) {
  const { attributes, spreads, nodes } = attributesOf(ctx.q, site.opening);
  const rest = { ...attributes };
  delete rest[site.styled];
  return {
    tag: site.opening.tagName.getText(),
    within: withinOf(site.opening),
    styled: site.styled,
    attributes: rest,
    spreads,
    style: flatten(valueOf(ctx, rel, nodes[site.styled])),
    children: childTextOf(site.opening, sites),
  };
}

// ---------------------------------------------------------------------------
// Reading the sites of a tree
// ---------------------------------------------------------------------------

/** Every site of a tree, by file: { <rel>: [record] }, files without sites left out. */
function readSites(ctx, expand) {
  const out = {};
  for (const rel of siteFiles(ctx.q)) {
    const sites = sitesOf(ctx, rel);
    if (sites.length === 0) continue;
    out[rel] = sites.map((s) => ({ kind: s.kind, ...(s.piece ? expand(ctx, rel, s, sites) : plainRecord(ctx, rel, s, sites)) }));
  }
  return out;
}

/** What the record is, written into it with the sites. */
const RECORD_ABOUT = 'The content containers and cards of the app as last reviewed, file by file in source order: every element whose content container or style is drawn by the shared Screen or Card pieces, by screenContentStyle or cardStyle, or by a stylesheet entry named content, list or card. Each is kept as check-ui-containers.mjs reads it: its tag (a Screen or Card read through the compiled component, as the element it draws), the functions it sits in, its other attributes and spreads as source text, its children as the length and SHA-256 of their source text, and its style resolved key for key. First taken from the tree before the pieces existed; brought up to date with `node scripts/check-ui-containers.mjs --update-record`, which prints every difference it accepts.';
/** The text of a record file holding `sites`. */
const recordText = (sites) => `${JSON.stringify({ about: RECORD_ABOUT, sites }, null, 1)}\n`;

// ---------------------------------------------------------------------------
// Compiling and loading the components (or a mutant of one)
// ---------------------------------------------------------------------------

const FIXTURE_TEXT = readFileSync(FIXTURE_FILE, 'utf8');
const RECORD = JSON.parse(FIXTURE_TEXT).sites;
const TOKENS = await import('../src/theme-tokens.ts');
const REAL_FNS = {
  screenContentStyle: (await import('../src/ui/screen-style.ts')).screenContentStyle,
  cardStyle: (await import('../src/ui/card-style.ts')).cardStyle,
};

const DIR = join(HERE, `.mutants-ui-containers-${process.pid}`);
process.on('exit', () => rmSync(DIR, { recursive: true, force: true }));
mkdirSync(DIR, { recursive: true });
const STUB_FILE = join(DIR, 'react-native-stand-in.mjs');
writeFileSync(STUB_FILE, 'export function View() { return null; }\nexport function Text() { return null; }\nexport function ScrollView() { return null; }\n');
const SCROLL_STUB_FILE = join(DIR, 'app-scroll-view-stand-in.mjs');
writeFileSync(SCROLL_STUB_FILE, 'export function ScrollView() { return null; }\n');
const stub = await import(pathToFileURL(STUB_FILE).href);
const scrollStub = await import(pathToFileURL(SCROLL_STUB_FILE).href);
/** The name a site's record gives the element a stand-in stands for. */
const STAND_INS = new Map([[stub.View, 'View'], [stub.Text, 'Text'], [stub.ScrollView, 'react-native ScrollView'], [scrollStub.ScrollView, 'ScrollView']]);
const appRequire = createRequire(join(APP_ROOT, 'package.json'));
/** The packages a compiled piece may import, and the file each is loaded from. */
const PROVIDED = {
  'react-native': STUB_FILE,
  'react/jsx-runtime': appRequire.resolve('react/jsx-runtime'),
  react: appRequire.resolve('react'),
};
/** The app files a compiled piece may import: the app's ScrollView as a stand-in; the pure style functions as they are. */
const PROVIDED_FILES = {
  [SCROLL_REL]: SCROLL_STUB_FILE,
  [SCREEN_STYLE_REL]: join(APP_ROOT, SCREEN_STYLE_REL),
  [CARD_STYLE_REL]: join(APP_ROOT, CARD_STYLE_REL),
};

let built = 0;
/** A component's source compiled and loaded: { fn } or { error }. */
async function loadPiece(rel, name, source) {
  try {
    const out = ts.transpileModule(source, {
      fileName: rel.split('/').pop(),
      reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    const errors = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
    if (errors.length > 0) return { error: `does not compile: ${ts.flattenDiagnosticMessageText(errors[0].messageText, ' ')}` };
    const unknown = [];
    const code = out.outputText.replace(/(from\s+|import\s+)(["'])([^"']+)\2/g, (whole, kw, _q, spec) => {
      const target = spec.startsWith('.') ? appSource.resolveModule(rel, spec) : null;
      const file = spec.startsWith('.') ? (target === null ? undefined : PROVIDED_FILES[target]) : PROVIDED[spec];
      if (file === undefined) {
        unknown.push(spec);
        return whole;
      }
      return `${kw}'${pathToFileURL(file).href}'`;
    });
    if (unknown.length > 0) return { error: `imports ${unknown.join(', ')}, which this suite does not provide` };
    built += 1;
    const file = join(DIR, `m${built}-${name}.mjs`);
    writeFileSync(file, code);
    const mod = await import(pathToFileURL(file).href);
    if (typeof mod[name] !== 'function') return { error: `exports no ${name} function` };
    return { fn: mod[name] };
  } catch (e) {
    return { error: String(e && e.message) };
  }
}

/** A distinct value for each prop: a function for a handler or a ref, an object otherwise, so that "the same value" is identity. */
const SENTINEL = Symbol('sentinel');
const sentinel = (name) => (/^on[A-Z]|^ref$/.test(name) ? Object.assign(() => name, { [SENTINEL]: name }) : { [SENTINEL]: name });
const sentinelName = (v) => (v !== null && (typeof v === 'object' || typeof v === 'function') && Object.hasOwn(v, SENTINEL) ? v[SENTINEL] : null);

/** A piece called as React would call it: the element it returns, or an error. */
function callPiece(fn, props) {
  try {
    const el = fn(props);
    if (!el || typeof el !== 'object' || !('type' in el)) return { error: `returns ${json(el)}, not one element` };
    return { el };
  } catch (e) {
    return { error: `threw: ${e && e.message}` };
  }
}

// ---------------------------------------------------------------------------
// Expanding a site drawn by a piece
// ---------------------------------------------------------------------------

/** For each piece: the prop that holds the drawn element's style, and the attribute of the piece that is read as the layout. */
const PIECE_STYLE = { container: 'contentContainerStyle', card: 'style' };

/**
 * The record of a site drawn by Screen or Card, read through the compiled
 * component `fn`: the props it is given are the attributes of the site
 * (`layout` and the style attribute as read from the source, every other
 * attribute and each spread as a sentinel, children as a sentinel), and the
 * record is made from the element it returns, mapping each sentinel back to
 * the attribute it stands for. A prop the element gets that is not a
 * sentinel, and an attribute whose sentinel does not arrive, are named.
 */
function pieceRecord(ctx, rel, site, sites, fn) {
  const { attributes, spreads, nodes } = attributesOf(ctx.q, site.opening);
  const styledProp = PIECE_STYLE[site.kind];
  const props = {};
  const problems = [];
  for (const [name, text] of Object.entries(attributes)) {
    if (name === 'key') continue;
    if (name === 'layout' || name === styledProp) props[name] = nodes[name] ? valueOf(ctx, rel, nodes[name]) : { [OPAQUE]: text };
    else props[name] = sentinel(name);
  }
  spreads.forEach((text, i) => {
    props[`@spread${i}`] = sentinel(`@spread${i}`);
  });
  const children = childTextOf(site.opening, sites);
  const childSentinel = sentinel('children');
  if (children !== '') props.children = childSentinel;
  const called = callPiece(fn, props);
  if (called.error) return { tag: `(${site.opening.tagName.getText()} ${called.error})`, within: withinOf(site.opening), problems: [called.error] };
  const el = called.el;
  const out = { tag: STAND_INS.get(el.type) ?? `(not a stand-in: ${el.type && el.type.name})`, within: withinOf(site.opening), styled: styledProp, attributes: {}, spreads: [], style: null, children: '' };
  if (attributes.key !== undefined) out.attributes.key = attributes.key;
  const arrived = new Set();
  for (const [prop, value] of Object.entries(el.props ?? {})) {
    if (prop === styledProp) {
      out.style = flatten(value);
      continue;
    }
    if (prop === 'children') {
      if (value === childSentinel) out.children = children;
      else problems.push(`children arrive as ${json(value)}`);
      arrived.add('children');
      continue;
    }
    const s = sentinelName(value);
    if (s === null) problems.push(`${prop} is added (${json(value)})`);
    else if (s.startsWith('@spread')) {
      if (s !== `@spread${prop.slice(7)}` && prop !== s) problems.push(`${s} arrives as ${prop}`);
      arrived.add(s);
    } else if (s !== prop) problems.push(`${s} arrives as ${prop}`);
    else {
      out.attributes[prop] = attributes[prop];
      arrived.add(prop);
    }
  }
  for (const name of Object.keys(props)) {
    if (name === 'layout' || name === styledProp) continue;
    if (!arrived.has(name)) problems.push(`${name} is not passed on`);
  }
  out.spreads = spreads.filter((_t, i) => arrived.has(`@spread${i}`));
  if (out.style === null) out.style = flatten(undefined);
  if (problems.length > 0) out.problems = problems;
  return out;
}

/** The expander for a pair of compiled components. */
const expanderOf = (pieces) => (ctx, rel, site, sites) => pieceRecord(ctx, rel, site, sites, site.kind === 'container' ? pieces.Screen : pieces.Card);

// ---------------------------------------------------------------------------
// The differences between the sites of a tree and the record
// ---------------------------------------------------------------------------

/** The fields of a site's record that are compared, each with the kind of difference it makes. */
const FIELD_KINDS = [['tag', 'element'], ['within', 'element'], ['attributes', 'attributes'], ['spreads', 'attributes'], ['style', 'style'], ['children', 'children']];
/** The order in which the kinds of difference of one site are printed. */
const KIND_ORDER = ['problem', 'gone', 'added', 'element', 'attributes', 'style', 'children'];

const sameField = (a, b, field) => json(a[field]) === json(b[field]);

/**
 * The sites of one file and kind in the record (`was`) paired with those of
 * the tree (`is`), in source order: [{ was: index | null, is: index | null }].
 * The pairing keeps the order of both lists and makes the fields that agree
 * as many as it can (each pair counts one, plus one per field that is the
 * same), so that a site added or gone in the middle of a file is named as
 * such instead of shifting every site after it.
 */
function pairSites(was, is) {
  const n = was.length;
  const m = is.length;
  const weight = (i, j) => 1 + FIELD_KINDS.filter(([f]) => sameField(was[i], is[j], f)).length;
  const best = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      best[i][j] = Math.max(best[i - 1][j], best[i][j - 1], best[i - 1][j - 1] + weight(i - 1, j - 1));
    }
  }
  const pairs = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && best[i][j] === best[i - 1][j - 1] + weight(i - 1, j - 1)) {
      pairs.push({ was: i - 1, is: j - 1 });
      i -= 1;
      j -= 1;
    } else if (i > 0 && (j === 0 || best[i][j] === best[i - 1][j])) {
      pairs.push({ was: i - 1, is: null });
      i -= 1;
    } else {
      pairs.push({ was: null, is: j - 1 });
      j -= 1;
    }
  }
  return pairs.reverse();
}

/** A record value as one line of text. */
const shown = (v) => (v === undefined ? '(none)' : json(v));

/** The style of a site as printed: each key of each known segment with its value, an unknown segment as its text. */
function styleLines(was, is) {
  const a = was ?? [];
  const b = is ?? [];
  const sameShape = a.length === b.length && a.every((seg, k) => Boolean(seg.known) === Boolean(b[k].known));
  if (!sameShape) return [`segments ${json(a)} -> ${json(b)}`];
  const out = [];
  a.forEach((seg, k) => {
    const at = a.length > 1 ? `segment ${k + 1} ` : '';
    if (seg.known) {
      for (const key of [...new Set([...Object.keys(seg.known), ...Object.keys(b[k].known)])].sort()) {
        if (json(seg.known[key]) !== json(b[k].known[key])) out.push(`${at}${key} ${shown(seg.known[key])} -> ${shown(b[k].known[key])}`);
      }
    } else if (seg.unknown !== b[k].unknown) out.push(`${at}${json(seg.unknown)} -> ${json(b[k].unknown)}`);
  });
  return out;
}

/**
 * One attribute that differs, as printed: `name old -> new` with both texts
 * whole (an attribute the element does not have is `(none)`) while each is
 * at most 160 characters. A longer text (content handed to a list as an
 * attribute, such as Home's ListHeaderComponent, is thousands of
 * characters) is printed as the length and SHA-256 of each side and the
 * stretch that differs, with 40 characters of the text they share on each
 * side of it; each side's stretch is cut at 400 characters, saying how many
 * are left out. `hash` is node:crypto's createHash.
 */
function changedText(name, was, is, hash) {
  const LONG = 160;
  const CONTEXT = 40;
  const STRETCH = 400;
  const a = was ?? '';
  const b = is ?? '';
  if (a.length <= LONG && b.length <= LONG) return `${name} ${was === undefined ? '(none)' : was} -> ${is === undefined ? '(none)' : is}`;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let tail = 0;
  while (tail < a.length - start && tail < b.length - start && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const before = a.slice(Math.max(0, start - CONTEXT), start);
  const after = a.slice(a.length - tail, a.length - tail + CONTEXT);
  const cut = (t) => (t.length <= STRETCH ? t : `${t.slice(0, STRETCH)}…(${t.length - STRETCH} more characters)`);
  const side = (t, mid) => `${start > CONTEXT ? '…' : ''}${JSON.stringify(before)}[${JSON.stringify(cut(mid))}]${JSON.stringify(after)}${tail > CONTEXT ? '…' : ''}`;
  const sum = (t, given) => (given === undefined ? '(none)' : `${t.length} characters, sha256 ${hash('sha256').update(t).digest('hex')}`);
  return `${name} ${sum(a, was)} -> ${sum(b, is)}; they differ from character ${start + 1}: ${side(a, a.slice(start, a.length - tail))} -> ${side(b, b.slice(start, b.length - tail))}`;
}

/** The attributes and spreads of a site as printed: each attribute that differs with its old and new text, and the spreads if they differ. */
function attributeLines(was, is) {
  const out = [];
  const a = was.attributes ?? {};
  const b = is.attributes ?? {};
  for (const name of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    if (a[name] !== b[name]) out.push(changedText(name, a[name], b[name], createHash));
  }
  if (!sameField(was, is, 'spreads')) out.push(`spreads ${json(was.spreads ?? [])} -> ${json(is.spreads ?? [])}`);
  return out;
}

/** A site as printed whole, for one added or gone. */
const siteSummary = (site) => `${json(site.attributes ?? {})}, spreads ${json(site.spreads ?? [])}, style ${json(site.style)}, children ${site.children === '' ? '(none)' : site.children}`;

/**
 * Every difference between the record and the sites of a tree, sorted by
 * file, then kind (content containers, then cards), then place, then kind
 * of difference: [{ rel, kind, difference, line }], where difference is
 * 'problem' (a Screen or Card that could not be read), 'gone', 'added',
 * 'element', 'attributes', 'style' or 'children', and line is the one line
 * printed for it.
 */
function recordDifferences(record, now) {
  const out = [];
  for (const rel of [...new Set([...Object.keys(record), ...Object.keys(now)])].sort()) {
    for (const kind of ['container', 'card']) {
      const was = (record[rel] ?? []).filter((s) => s.kind === kind);
      const is = (now[rel] ?? []).filter((s) => s.kind === kind);
      for (const pair of pairSites(was, is)) {
        const a = pair.was === null ? null : was[pair.was];
        const b = pair.is === null ? null : is[pair.is];
        const site = b ?? a;
        const place = pair.is === null ? `(was ${pair.was + 1})` : `${pair.is + 1}`;
        const where = `${rel} ${kind} ${place} (${site.tag} in ${site.within || 'the file'})`;
        const found = [];
        if (b && b.problems) found.push(['problem', b.problems.join('; ')]);
        if (a === null) found.push(['added', siteSummary(b)]);
        else if (b === null) found.push(['gone', siteSummary(a)]);
        else {
          const element = ['tag', 'within'].filter((f) => !sameField(a, b, f)).map((f) => `${f} ${shown(a[f])} -> ${shown(b[f])}`);
          if (element.length > 0) found.push(['element', element.join('; ')]);
          const attributes = attributeLines(a, b);
          if (attributes.length > 0) found.push(['attributes', attributes.join('; ')]);
          if (!sameField(a, b, 'style')) found.push(['style', styleLines(a.style, b.style).join('; ')]);
          if (!sameField(a, b, 'children')) found.push(['children', `${a.children === '' ? '(none)' : a.children} -> ${b.children === '' ? '(none)' : b.children}`]);
        }
        found.sort((x, y) => KIND_ORDER.indexOf(x[0]) - KIND_ORDER.indexOf(y[0]));
        for (const [difference, text] of found) out.push({ rel, kind, difference, line: `${where}: ${difference}: ${text}` });
      }
    }
  }
  return out;
}

/** The sites of a tree read as the comparison reads them: Screen and Card expanded through the compiled components. */
const treeSites = (q, pieces, tokens = TOKENS, fns = REAL_FNS) => readSites(makeContext(q, tokens, fns), expanderOf(pieces));

/** The differences between the sites of a tree and the record: [line]. */
function siteProblems(q, pieces, tokens = TOKENS, fns = REAL_FNS, record = RECORD) {
  return recordDifferences(record, treeSites(q, pieces, tokens, fns)).map((d) => d.line);
}

// ---------------------------------------------------------------------------
// Bringing the record up to date (--update-record)
// ---------------------------------------------------------------------------

const UPDATE_FLAG = '--update-record';
/** The flag that accepts each kind of difference other than children. */
const ACCEPT_FLAGS = {
  style: '--accept-style-changes',
  attributes: '--accept-attribute-changes',
  element: '--accept-element-changes',
  added: '--accept-sites-added-or-gone',
  gone: '--accept-sites-added-or-gone',
};
const KNOWN_FLAGS = new Set([UPDATE_FLAG, ...Object.values(ACCEPT_FLAGS)]);

/** The flags of an update: { accepted: Set, unknown: [flag] }. */
function updateFlags(args) {
  const accepted = new Set(args.filter((a) => Object.values(ACCEPT_FLAGS).includes(a)));
  return { accepted, unknown: args.filter((a) => !KNOWN_FLAGS.has(a)) };
}

/**
 * Brings the record in `file` up to date from the sites of the tree `q`:
 * prints (through `log`) every difference, then writes the record of the
 * tree into `file` only when something differs, no site is a problem, and
 * every kind of difference other than children is accepted by its flag in
 * `accepted`. Returns { status: 'nothing' | 'written' | 'refused', differences }.
 */
function updateRecord(q, pieces, file, accepted, log, tokens = TOKENS) {
  const record = JSON.parse(readFileSync(file, 'utf8')).sites;
  const now = treeSites(q, pieces, tokens);
  const differences = recordDifferences(record, now);
  if (differences.length === 0) {
    log('check-ui-containers: nothing differs from the record; nothing written.');
    return { status: 'nothing', differences };
  }
  log(`check-ui-containers: ${differences.length} difference(s) from the record:`);
  for (const d of differences) log(`  ${d.line}`);
  const problems = differences.filter((d) => d.difference === 'problem');
  const missing = [...new Set(differences.filter((d) => ACCEPT_FLAGS[d.difference] !== undefined).map((d) => ACCEPT_FLAGS[d.difference]))]
    .filter((flag) => !accepted.has(flag)).sort();
  if (problems.length > 0 || missing.length > 0) {
    if (problems.length > 0) log(`refused: ${problems.length} site(s) could not be read through Screen or Card (see "problem" above); no flag accepts that.`);
    if (missing.length > 0) log(`refused: differences other than children need ${missing.join(' and ')}; nothing written.`);
    return { status: 'refused', differences };
  }
  writeFileSync(file, recordText(now));
  const all = Object.values(now).flat();
  log(`written: ${file} (${all.filter((s) => s.kind === 'container').length} container sites and ${all.filter((s) => s.kind === 'card').length} card sites in ${Object.keys(now).length} files)`);
  return { status: 'written', differences };
}

/**
 * The update as the command line runs it: reads the flags in `args` (the
 * arguments after the script's name), refuses any flag that is not one of
 * the update's before reading anything, then brings the record in `file` up
 * to date from the tree `q`. Returns the exit code: 1 for an unknown flag or
 * a refusal, 0 when the record was written or nothing differs.
 */
function runUpdateCommand(args, q, pieces, file, log) {
  const { accepted, unknown } = updateFlags(args);
  if (unknown.length > 0) {
    log(`check-ui-containers: unknown flag(s) ${unknown.join(', ')}; the flags are ${[...KNOWN_FLAGS].join(', ')}. Nothing written.`);
    return 1;
  }
  const { status } = updateRecord(q, pieces, file, accepted, log);
  return status === 'refused' ? 1 : 0;
}

/**
 * The record the command line brings up to date: the fixture, or the file
 * named by RECORD_FILE_ENV, which this suite's own checks of the command line
 * set to a copy in its temporary folder so that they never write the record.
 */
const RECORD_FILE_ENV = 'CHECK_UI_CONTAINERS_RECORD_FILE';

if (process.argv.includes(UPDATE_FLAG)) {
  const screen = await loadPiece(SCREEN_REL, 'Screen', appSource.text(SCREEN_REL));
  const card = await loadPiece(CARD_REL, 'Card', appSource.text(CARD_REL));
  if (!screen.fn || !card.fn) {
    console.log(`check-ui-containers: the pieces could not be loaded (${[screen.error, card.error].filter(Boolean).join('; ')}); nothing written.`);
    process.exit(1);
  }
  process.exit(runUpdateCommand(process.argv.slice(2), appSource, { Screen: screen.fn, Card: card.fn }, process.env[RECORD_FILE_ENV] || FIXTURE_FILE, (line) => console.log(line)));
}

// ---------------------------------------------------------------------------
// 1. The pure functions
// ---------------------------------------------------------------------------

/** The rules of the functions; `report(name, ok, detail)`. */
function runFunctionChecks(fns, report) {
  const attempt = (fn) => {
    try {
      return fn();
    } catch (e) {
      return [`threw: ${e && e.message}`];
    }
  };
  const full = { padding: 24, paddingTop: 48, paddingBottom: 40, gap: 14, alignItems: 'center', flexGrow: 1 };
  for (const [key, value] of Object.entries(full)) {
    const p = attempt(() => {
      const got = fns.screenContentStyle({ [key]: value });
      return json(got) === json({ [key]: value }) ? [] : [`gives ${json(got)}`];
    });
    report(`screenContentStyle: ${key} alone sets ${key} to the value given (${json(value)}) and nothing else`, p.length === 0, p.join('; '));
  }
  const all = attempt(() => {
    const got = fns.screenContentStyle(full);
    return json(Object.keys(got).sort()) === json(Object.keys(full).sort()) && Object.entries(full).every(([k, v]) => got[k] === v) ? [] : [`gives ${json(got)}`];
  });
  report('screenContentStyle: every property together, each with its own value', all.length === 0, all.join('; '));
  const none = attempt(() => {
    const got = fns.screenContentStyle({});
    return json(got) === '{}' ? [] : [`gives ${json(got)}`];
  });
  report('screenContentStyle: an empty layout sets nothing (no padding, gap or placement of its own)', none.length === 0, none.join('; '));
  const stray = attempt(() => {
    const got = fns.screenContentStyle({ gap: 8, backgroundColor: 'red', margin: 3 });
    return json(got) === json({ gap: 8 }) ? [] : [`gives ${json(got)}`];
  });
  report('screenContentStyle: a property that is not a layout property is not passed on', stray.length === 0, stray.join('; '));
  const card = attempt(() => {
    const out = [];
    for (const layout of [{ borderRadius: 12, padding: 14, gap: 8 }, { borderRadius: 10, padding: 12, gap: 6 }, { borderRadius: 14, padding: 16, gap: 10 }]) {
      const got = fns.cardStyle(layout);
      const want = { borderWidth: 1, ...layout };
      if (json(Object.keys(got).sort()) !== json(Object.keys(want).sort()) || Object.entries(want).some(([k, v]) => got[k] !== v)) out.push(`${json(layout)} gives ${json(got)}`);
    }
    return out;
  });
  report('cardStyle: a one-point border and the layout\'s borderRadius, padding and gap, each its own value, and nothing else', card.length === 0, card.join('; '));
  const cardStray = attempt(() => {
    const got = fns.cardStyle({ borderRadius: 12, padding: 12, gap: 8, backgroundColor: 'red' });
    return Object.hasOwn(got, 'backgroundColor') ? [`gives ${json(got)}`] : [];
  });
  report('cardStyle: no colour (a property that is not a card property is not passed on)', cardStray.length === 0, cardStray.join('; '));
}

console.log('check-ui-containers: screenContentStyle and cardStyle, loaded under Node');
runFunctionChecks(REAL_FNS, (name, ok, detail) => check(name, ok, detail));

{
  const loader = mutantLoader({ root: APP_ROOT, tag: 'ui-containers-fns' });
  const FN_MUTANTS = [
    ['padding not set', 'screenContentStyle: padding alone', SCREEN_STYLE_REL, '  if (layout.padding !== undefined) style.padding = layout.padding;\n', ''],
    ['paddingTop set as paddingBottom', 'screenContentStyle: paddingTop alone', SCREEN_STYLE_REL, 'style.paddingTop = layout.paddingTop', 'style.paddingBottom = layout.paddingTop'],
    ['paddingBottom not set', 'screenContentStyle: paddingBottom alone', SCREEN_STYLE_REL, '  if (layout.paddingBottom !== undefined) style.paddingBottom = layout.paddingBottom;\n', ''],
    ['gap changed on the way', 'screenContentStyle: gap alone', SCREEN_STYLE_REL, 'style.gap = layout.gap;', 'style.gap = layout.gap + 2;'],
    ['alignItems not set', 'screenContentStyle: alignItems alone', SCREEN_STYLE_REL, '  if (layout.alignItems !== undefined) style.alignItems = layout.alignItems;\n', ''],
    ['flexGrow not set', 'screenContentStyle: flexGrow alone', SCREEN_STYLE_REL, '  if (layout.flexGrow !== undefined) style.flexGrow = layout.flexGrow;\n', ''],
    ['a default gap of its own', 'screenContentStyle: an empty layout', SCREEN_STYLE_REL, '  const style: ViewStyle = {};', '  const style: ViewStyle = { gap: 14 };'],
    ['the whole layout passed on', 'screenContentStyle: a property that is not', SCREEN_STYLE_REL, '  const style: ViewStyle = {};', '  const style: ViewStyle = { ...layout } as ViewStyle;'],
    ['a border two points wide', 'cardStyle: a one-point border', CARD_STYLE_REL, 'borderWidth: 1,', 'borderWidth: 2,'],
    ['the radius not set', 'cardStyle: a one-point border', CARD_STYLE_REL, ' borderRadius: layout.borderRadius,', ''],
    ['the padding fixed at 12', 'cardStyle: a one-point border', CARD_STYLE_REL, 'padding: layout.padding,', 'padding: 12,'],
    ['the gap not set', 'cardStyle: a one-point border', CARD_STYLE_REL, ', gap: layout.gap }', ' }'],
    ['a colour of its own', 'cardStyle: no colour', CARD_STYLE_REL, '  return { borderWidth: 1,', "  return { ...layout, borderWidth: 1,"],
  ];
  for (const [label, expected, rel, from, to] of FN_MUTANTS) {
    let fns;
    try {
      const mod = await loader.mutate(rel, [[from, to]]);
      fns = { ...REAL_FNS, ...(rel === SCREEN_STYLE_REL ? { screenContentStyle: mod.screenContentStyle } : { cardStyle: mod.cardStyle }) };
    } catch (e) {
      check(`mutant caught: ${label} (by "${expected}…")`, false, `the mutant could not be built: ${e && e.message}`);
      continue;
    }
    const failing = [];
    runFunctionChecks(fns, (name, ok) => {
      if (!ok) failing.push(name);
    });
    check(`mutant caught: ${label} (by "${expected}…")`, failing.some((n) => n.startsWith(expected)), `failing: ${json(failing)}`);
  }
}

// ---------------------------------------------------------------------------
// 2. The components
// ---------------------------------------------------------------------------

/** The flattened known style of a value (one segment expected). */
const plainStyle = (v) => {
  const f = flatten(v);
  return f.length === 1 && f[0].known ? f[0].known : f.length === 0 ? {} : f;
};

/**
 * The prop names that the screens converted to Screen give it today, and
 * those that screens give the app's ScrollView, read from the source, with
 * the props a scroll view is given through the spreads the app uses
 * (NOTE_VIEW_SCROLL_PROPS gives keyboardShouldPersistTaps). `key` is React's
 * own and never reaches a component.
 */
function propsInUse(tag, scrollTarget) {
  const names = new Set();
  for (const rel of appSource.scanTree('src')) {
    if (importTarget(appSource, rel, tag) !== scrollTarget) continue;
    for (const el of appSource.jsxElements(rel, tag)) for (const k of el.attributes.keys()) names.add(k);
  }
  names.delete('key');
  return [...names].sort();
}
const ACCESSIBILITY_PROPS = ['accessible', 'accessibilityLabel', 'accessibilityHint', 'accessibilityRole', 'accessibilityState', 'accessibilityValue',
  'accessibilityActions', 'onAccessibilityAction', 'accessibilityLiveRegion', 'accessibilityElementsHidden', 'importantForAccessibility',
  'accessibilityViewIsModal', 'nativeID', 'testID'];
const SCROLL_PROPS = [...new Set([...propsInUse('ScrollView', `${SCROLL_REL}#ScrollView`), ...propsInUse('Screen', `${SCREEN_REL}#Screen`),
  'keyboardShouldPersistTaps', 'automaticallyAdjustKeyboardInsets', 'refreshControl', 'ref', 'onScrollBeginDrag', 'onLayout', 'style', ...ACCESSIBILITY_PROPS])]
  .filter((n) => n !== 'contentContainerStyle' && n !== 'layout').sort();
const VIEW_PROPS = [...new Set(['onLayout', 'pointerEvents', 'style', ...ACCESSIBILITY_PROPS, ...propsInUse('Card', `${CARD_REL}#Card`)])]
  .filter((n) => n !== 'layout' && n !== 'style').sort();

/** What a piece did with `names` given as sentinels: problems (a value not passed on unchanged, or a prop added). */
function passThrough(fn, base, names, styleProp) {
  const given = Object.fromEntries(names.map((n) => [n, sentinel(n)]));
  const children = sentinel('children');
  const called = callPiece(fn, { ...base, ...given, children });
  if (called.error) return [called.error];
  const out = [];
  for (const n of names) if (called.el.props[n] !== given[n]) out.push(`${n} arrives as ${json(called.el.props[n])}`);
  if (called.el.props.children !== children) out.push('the children are not passed on');
  const extra = Object.keys(called.el.props).filter((k) => !(k in given) && k !== 'children' && k !== styleProp);
  if (extra.length > 0) out.push(`added: ${extra.join(', ')}`);
  return out;
}

function runScreenChecks(Screen, report) {
  const attempt = (fn) => {
    try {
      return fn();
    } catch (e) {
      return [`threw: ${e && e.message}`];
    }
  };
  const layout = { padding: 24, paddingTop: 48, paddingBottom: 40, gap: 14, alignItems: 'center', flexGrow: 1 };
  const one = attempt(() => {
    const children = sentinel('children');
    const c = callPiece(Screen, { layout: { gap: 10 }, children });
    if (c.error) return [c.error];
    if (c.el.type !== scrollStub.ScrollView) return [`renders ${STAND_INS.get(c.el.type) ?? (c.el.type && c.el.type.name)}, not the app's ScrollView`];
    return c.el.props.children === children && c.el.props.contentContainerStyle !== undefined ? [] : ['the ScrollView it returns does not hold the children and the layout (a wrapper)'];
  });
  report('Screen renders exactly one element: the app\'s ScrollView (src/components/ScrollView.tsx), with no wrapper', one.length === 0, one.join('; '));
  for (const [key, value] of Object.entries(layout)) {
    const p = attempt(() => {
      const c = callPiece(Screen, { layout: { [key]: value } });
      if (c.error) return [c.error];
      const got = plainStyle(c.el.props.contentContainerStyle);
      return json(got) === json({ [key]: value }) ? [] : [`the content container is ${json(got)}`];
    });
    report(`Screen: layout.${key} lays out the content container with ${key} ${json(value)} and nothing else`, p.length === 0, p.join('; '));
  }
  const bare = attempt(() => {
    const c = callPiece(Screen, { layout: {} });
    if (c.error) return [c.error];
    const out = [];
    if (json(plainStyle(c.el.props.contentContainerStyle)) !== '{}') out.push(`the content container is ${json(c.el.props.contentContainerStyle)}`);
    if (Array.isArray(c.el.props.contentContainerStyle)) out.push('the content container style is an array, not one object');
    const extra = Object.keys(c.el.props).filter((k) => k !== 'contentContainerStyle');
    if (extra.length > 0) out.push(`added: ${extra.join(', ')}`);
    return out;
  });
  report('Screen: with an empty layout and no other prop, the ScrollView gets one empty content style and nothing else (no background, padding or gap of its own)', bare.length === 0, bare.join('; '));
  const after = attempt(() => {
    const own = { backgroundColor: 'red', gap: 3 };
    const c = callPiece(Screen, { layout: { padding: 24, gap: 14 }, contentContainerStyle: own });
    if (c.error) return [c.error];
    const list = c.el.props.contentContainerStyle;
    const out = [];
    if (!Array.isArray(list) || list[list.length - 1] !== own) out.push('the caller\'s contentContainerStyle is not passed on last, as the same value');
    if (json(plainStyle(list)) !== json({ backgroundColor: 'red', gap: 3, padding: 24 })) out.push(`the content container is ${json(plainStyle(list))}`);
    return out;
  });
  report('Screen: a contentContainerStyle the caller gives comes after the layout\'s style, as the same value, so it wins', after.length === 0, after.join('; '));
  const pass = attempt(() => passThrough(Screen, { layout: { gap: 10 } }, SCROLL_PROPS, 'contentContainerStyle'));
  report(`Screen: the ${SCROLL_PROPS.length} props screens give a scroll view (${SCROLL_PROPS.join(', ')}), ref and the children reach the ScrollView unchanged, and nothing is added (the layout is not passed on)`,
    pass.length === 0, pass.join('; '));
}

function runCardChecks(Card, report) {
  const attempt = (fn) => {
    try {
      return fn();
    } catch (e) {
      return [`threw: ${e && e.message}`];
    }
  };
  const one = attempt(() => {
    const children = sentinel('children');
    const c = callPiece(Card, { layout: { borderRadius: 12, padding: 14, gap: 8 }, children });
    if (c.error) return [c.error];
    if (c.el.type !== stub.View) return [`renders ${STAND_INS.get(c.el.type) ?? (c.el.type && c.el.type.name)}, not React Native's View`];
    return c.el.props.children === children && c.el.props.style !== undefined ? [] : ['the View it returns does not hold the children and the card\'s style (a wrapper)'];
  });
  report('Card renders exactly one element: React Native\'s View, with no wrapper', one.length === 0, one.join('; '));
  for (const [key, value] of [['borderRadius', 14], ['padding', 16], ['gap', 6]]) {
    const p = attempt(() => {
      const base = { borderRadius: 12, padding: 12, gap: 8 };
      const c = callPiece(Card, { layout: { ...base, [key]: value } });
      if (c.error) return [c.error];
      const got = plainStyle(c.el.props.style);
      const want = { borderWidth: 1, ...base, [key]: value };
      return json(got) === json(Object.fromEntries(Object.entries(want).sort(([a], [b]) => (a < b ? -1 : 1)))) ? [] : [`the card is ${json(got)}`];
    });
    report(`Card: layout.${key} draws the card with ${key} ${value}, a one-point border and nothing else`, p.length === 0, p.join('; '));
  }
  const bare = attempt(() => {
    const c = callPiece(Card, { layout: { borderRadius: 10, padding: 12, gap: 6 } });
    if (c.error) return [c.error];
    const out = [];
    if (Array.isArray(c.el.props.style)) out.push('the style is an array, not one object');
    const extra = Object.keys(c.el.props).filter((k) => k !== 'style');
    if (extra.length > 0) out.push(`added: ${extra.join(', ')}`);
    if (Object.keys(plainStyle(c.el.props.style)).some((k) => /color/i.test(k))) out.push('a colour of its own');
    return out;
  });
  report('Card: with only a layout, the View gets the card\'s style as one object and nothing else (no colour of its own)', bare.length === 0, bare.join('; '));
  const after = attempt(() => {
    const own = { backgroundColor: 'red', borderColor: 'blue', borderWidth: 2 };
    const c = callPiece(Card, { layout: { borderRadius: 12, padding: 14, gap: 8 }, style: own });
    if (c.error) return [c.error];
    const list = c.el.props.style;
    const out = [];
    if (!Array.isArray(list) || list[list.length - 1] !== own) out.push('the caller\'s style is not passed on last, as the same value');
    if (json(plainStyle(list)) !== json({ backgroundColor: 'red', borderColor: 'blue', borderRadius: 12, borderWidth: 2, gap: 8, padding: 14 })) out.push(`the card is ${json(plainStyle(list))}`);
    return out;
  });
  report('Card: a style the caller gives (colours, a wider border) comes after the card\'s style, as the same value, so it wins', after.length === 0, after.join('; '));
  const pass = attempt(() => passThrough(Card, { layout: { borderRadius: 12, padding: 12, gap: 8 } }, VIEW_PROPS, 'style'));
  report(`Card: the ${VIEW_PROPS.length} props of a view (${VIEW_PROPS.join(', ')}) and the children reach the View unchanged, and nothing is added (the layout is not passed on)`,
    pass.length === 0, pass.join('; '));
}

/** What a piece's file imports, beyond types: problems against the allowed '<file or package>#<name>' list. */
function pieceImportProblems(q, rel, allowed) {
  const out = [];
  for (const i of q.imports(rel)) {
    if (i.typeOnly) continue;
    const where = i.module.startsWith('.') ? q.resolveModule(rel, i.module) : i.module;
    if (!allowed.includes(`${where}#${i.imported}`)) out.push(`${rel} imports ${i.imported} from ${i.module}`);
  }
  return out;
}
const SCREEN_IMPORTS = [`${SCROLL_REL}#ScrollView`, `${SCREEN_STYLE_REL}#screenContentStyle`];
const CARD_IMPORTS = ['react-native#View', `${CARD_STYLE_REL}#cardStyle`];

console.log('check-ui-containers: the Screen and Card components, compiled, with React Native replaced by stand-ins');
const SCREEN_SOURCE = appSource.text(SCREEN_REL);
const CARD_SOURCE = appSource.text(CARD_REL);
const realScreen = await loadPiece(SCREEN_REL, 'Screen', SCREEN_SOURCE);
const realCard = await loadPiece(CARD_REL, 'Card', CARD_SOURCE);
check('Screen.tsx and Card.tsx compile and load under Node, with React Native and the app\'s ScrollView replaced by stand-ins',
  realScreen.error === undefined && realCard.error === undefined, [realScreen.error, realCard.error].filter(Boolean).join('; '));
if (realScreen.fn) runScreenChecks(realScreen.fn, (name, ok, detail) => check(name, ok, detail));
if (realCard.fn) runCardChecks(realCard.fn, (name, ok, detail) => check(name, ok, detail));
{
  const s = pieceImportProblems(appSource, SCREEN_REL, SCREEN_IMPORTS);
  check('Screen.tsx imports only the app\'s ScrollView and screenContentStyle (no theme, so no colour of its own; not React Native\'s ScrollView)', s.length === 0, s.join('; '));
  const c = pieceImportProblems(appSource, CARD_REL, CARD_IMPORTS);
  check('Card.tsx imports only React Native\'s View and cardStyle (no theme, so no colour of its own)', c.length === 0, c.join('; '));
}

console.log('check-ui-containers: mutants of Screen.tsx and Card.tsx');
const PIECE_MUTANTS = [
  ['Screen', 'the layout not applied (an empty content style)', 'Screen: layout.padding',
    [['const content = screenContentStyle(layout);', 'const content = screenContentStyle({});']]],
  ['Screen', 'the layout\'s gap dropped on the way', 'Screen: layout.gap',
    [['const content = screenContentStyle(layout);', 'const content = screenContentStyle({ ...layout, gap: undefined });']]],
  ['Screen', 'a default padding of its own', 'Screen: with an empty layout',
    [['const content = screenContentStyle(layout);', 'const content = screenContentStyle({ padding: 24, ...layout });']]],
  ['Screen', 'the caller\'s contentContainerStyle put before the layout\'s', 'Screen: a contentContainerStyle the caller gives',
    [['[content, contentContainerStyle]', '[contentContainerStyle, content]']]],
  ['Screen', 'the caller\'s contentContainerStyle dropped', 'Screen: a contentContainerStyle the caller gives',
    [['contentContainerStyle === undefined ? content : [content, contentContainerStyle]', 'content']]],
  ['Screen', 'the refresh control not passed on', 'Screen: the ',
    [['{ layout, contentContainerStyle, ...scroll }', '{ layout, contentContainerStyle, refreshControl, ...scroll }']]],
  ['Screen', 'the keyboard\'s tap handling not passed on', 'Screen: the ',
    [['{ layout, contentContainerStyle, ...scroll }', '{ layout, contentContainerStyle, keyboardShouldPersistTaps, ...scroll }']]],
  ['Screen', 'the ref not passed on', 'Screen: the ',
    [['{ layout, contentContainerStyle, ...scroll }', '{ layout, contentContainerStyle, ref, ...scroll }']]],
  ['Screen', 'the layout handed on to the ScrollView', 'Screen: the ',
    [['<ScrollView {...scroll}', '<ScrollView {...scroll} layout={layout}']]],
  ['Screen', 'a background of its own', 'Screen: with an empty layout',
    [['<ScrollView {...scroll}', "<ScrollView style={{ backgroundColor: '#ffffff' }} {...scroll}"]]],
  ['Screen', 'React Native\'s ScrollView instead of the app\'s', 'Screen renders exactly one element',
    [["import { ScrollView } from '../components/ScrollView';", "import { ScrollView } from 'react-native';"]]],
  ['Card', 'the layout not applied', 'Card: layout.borderRadius',
    [['const card = cardStyle(layout);', 'const card = cardStyle({ borderRadius: 12, padding: 12, gap: 8 });']]],
  ['Card', 'the caller\'s style put before the card\'s', 'Card: a style the caller gives',
    [['[card, style]', '[style, card]']]],
  ['Card', 'the caller\'s style dropped', 'Card: a style the caller gives',
    [['style === undefined ? card : [card, style]', 'card']]],
  ['Card', 'onLayout not passed on', 'Card: the ',
    [['{ layout, style, ...view }', '{ layout, style, onLayout, ...view }']]],
  ['Card', 'the accessibility props dropped', 'Card: the ',
    [['<View {...view}', '<View {...Object.fromEntries(Object.entries(view).filter(([k]) => !/^accessib/.test(k)))}']]],
  ['Card', 'a background of its own', 'Card: with only a layout',
    [['const card = cardStyle(layout);', "const card = { ...cardStyle(layout), backgroundColor: '#ffffff' };"]]],
  ['Card', 'the View wrapped in another View', 'Card renders exactly one element',
    [['return <View {...view} style={style === undefined ? card : [card, style]} />;', 'return <View><View {...view} style={style === undefined ? card : [card, style]} /></View>;']]],
];
const LOADED_MUTANTS = [];
for (const [piece, label, expected, pairs] of PIECE_MUTANTS) {
  const rel = piece === 'Screen' ? SCREEN_REL : CARD_REL;
  let source = piece === 'Screen' ? SCREEN_SOURCE : CARD_SOURCE;
  const missing = pairs.filter(([from]) => !source.includes(from));
  if (missing.length > 0) {
    check(`mutant caught: ${piece}: ${label} (by "${expected}…")`, false, `the mutant could not be built: mutation anchor not found in ${rel}: ${missing[0][0]}`);
    continue;
  }
  for (const [from, to] of pairs) source = source.replace(from, to);
  const m = await loadPiece(rel, piece, source);
  if (m.error !== undefined) {
    check(`mutant caught: ${piece}: ${label} (by "${expected}…")`, false, `the mutant could not be built: ${m.error}`);
    continue;
  }
  LOADED_MUTANTS.push([piece, label, m.fn]);
  const failing = [];
  try {
    (piece === 'Screen' ? runScreenChecks : runCardChecks)(m.fn, (name, ok) => {
      if (!ok) failing.push(name);
    });
  } catch (e) {
    failing.push(`(the checks threw: ${e && e.message})`);
  }
  check(`mutant caught: ${piece}: ${label} (by "${expected}…")`, failing.some((n) => n.startsWith(expected)), `failing: ${json(failing)}`);
}
{
  const edit = (rel, from, to) => {
    const text = appSource.text(rel);
    return text.includes(from) ? appSource.withOverlay({ [rel]: text.replace(from, to) }) : null;
  };
  const m1 = edit(SCREEN_REL, "import { screenContentStyle, type ScreenLayout } from './screen-style';", "import { screenContentStyle, type ScreenLayout } from './screen-style';\nimport { useTheme } from '../theme';");
  check('mutant caught: Screen.tsx taking the theme (a colour of its own could follow)', m1 !== null && pieceImportProblems(m1, SCREEN_REL, SCREEN_IMPORTS).length > 0, m1 === null ? 'the mutant could not be built: anchor not found' : '');
  const m2 = edit(CARD_REL, "import { View, type ViewProps } from 'react-native';", "import { Pressable as View, type ViewProps } from 'react-native';");
  check('mutant caught: Card.tsx drawing a Pressable under the name View', m2 !== null && pieceImportProblems(m2, CARD_REL, CARD_IMPORTS).length > 0, m2 === null ? 'the mutant could not be built: anchor not found' : '');
}

// ---------------------------------------------------------------------------
// 3. The sites against the record
// ---------------------------------------------------------------------------

console.log('check-ui-containers: every content container and card of the app against the record as last reviewed');
const SWAP_FILE = 'src/screens/SwapScreen.tsx';
const PIECES = { Screen: realScreen.fn, Card: realCard.fn };
/** A rule's problems, or the error it threw as its one problem. */
const guarded = (rule) => {
  try {
    return rule();
  } catch (e) {
    return [`the rule threw: ${e && e.stack}`];
  }
};
const recordCounts = (kind) => Object.values(RECORD).flat().filter((s) => s.kind === kind).length;
check(`the record holds the sites as last reviewed: ${recordCounts('container')} content containers and ${recordCounts('card')} cards in ${Object.keys(RECORD).length} files, each Screen or Card as the element it draws, none a site that could not be read`,
  recordCounts('container') > 100 && recordCounts('card') > 50 && Object.values(RECORD).flat().every((s) => !/^\(/.test(s.tag) && s.tag !== 'Screen' && s.tag !== 'Card' && s.problems === undefined),
  `${recordCounts('container')} and ${recordCounts('card')}`);
const realSites = PIECES.Screen && PIECES.Card ? guarded(() => siteProblems(appSource, PIECES)) : ['the components could not be loaded'];
check('every content container and card is drawn as the record holds it: the same kind of element, in the same function, with the same attributes, spreads and children, and a style that resolves key for key to the same values (tokens and the pure functions as loaded; Screen and Card expanded through the compiled components)',
  realSites.length === 0, realSites.slice(0, 12).join('\n      '));

/**
 * The styles named content, list or card left in a stylesheet
 * (`StyleSheet.create`) under src, the pieces' own folder aside, as
 * '<file>#<stylesheet>.<style>'.
 */
function stylesLeft(q) {
  const out = [];
  for (const rel of siteFiles(q)) {
    const visit = (n) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && isStyleSheetCreate(strip(n.initializer))) {
        const arg = strip(n.initializer).arguments[0];
        if (ts.isObjectLiteralExpression(arg)) {
          for (const p of arg.properties) {
            const name = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null;
            if (name !== null && [...CONTAINER_ENTRIES, ...CARD_ENTRIES].includes(name)) out.push(`${rel}#${n.name.text}.${name}`);
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(q.parse(rel));
  }
  return out.sort();
}
/**
 * The styles that stay, each with the reason: the approval sheet of
 * WalletConnect (its card is the sheet's frame, not a card) and the account
 * switcher's list are left as they are; the Settings stylesheet is held
 * style for style to its record by check-settings-split, which a removed
 * style would fail.
 */
const STYLES_LEFT = [
  'src/components/AccountSwitcher.tsx#styles.list',
  'src/components/WcApprovalSheet.tsx#styles.card',
  'src/components/WcApprovalSheet.tsx#styles.content',
  'src/screens/settings/styles.ts#styles.content',
];
{
  const left = guarded(() => stylesLeft(appSource));
  check(`the only content, list and card styles left in a stylesheet are the ${STYLES_LEFT.length} of the approval sheet, the account switcher and Settings; every other screen draws them with Screen, Card, screenContentStyle or cardStyle`,
    json(left) === json(STYLES_LEFT), json(left));
  const withCard = appSource.withOverlay({ 'src/screens/StakingViews.tsx': appSource.text('src/screens/StakingViews.tsx').replace('const styles = StyleSheet.create({\n', 'const styles = StyleSheet.create({\n  card: { borderRadius: 12, borderWidth: 1, padding: 14, gap: 8 },\n') });
  const found = guarded(() => stylesLeft(withCard));
  check('mutant caught: a card style written into a converted screen\'s stylesheet again', json(found) !== json(STYLES_LEFT) && found.includes('src/screens/StakingViews.tsx#styles.card'), json(found));
}

console.log('check-ui-containers: bringing the record up to date (--update-record), on overlays of the tree and a copy of the record');
{
  // Every update here runs on an overlay of the tree (no source file is
  // written) and writes into a copy of a record in this run's own folder,
  // never into the record itself. The copy holds the sites of the tree as it
  // is now, so that these checks show what the update does whether or not
  // the tree still agrees with the record (that is the check above).
  let CURRENT = {};
  try {
    CURRENT = treeSites(appSource, PIECES);
  } catch (e) {
    // Each update below then fails by its own name.
    check('the sites of the tree can be read for the update\'s checks', false, `the reading threw: ${e && e.stack}`);
  }
  const COPY = join(DIR, 'record-copy.json');
  const BALANCE = 'src/components/BalanceChangePreview.tsx';
  /** An overlay from edits [file, from, to]: { overlay } or { error } when a file or an anchor is not found. */
  const overlayOf = (edits) => {
    const overlay = {};
    for (const [rel, from, to] of edits) {
      let text;
      try {
        text = overlay[rel] ?? appSource.text(rel);
      } catch (e) {
        return { error: `${rel} could not be read: ${e && e.message}` };
      }
      if (!text.includes(from)) return { error: `mutation anchor not found in ${rel}: ${from}` };
      overlay[rel] = text.replace(from, to);
    }
    return { overlay };
  };
  /**
   * One update of a fresh copy of the record: the result, the printed lines,
   * and the copy as it is afterwards. The copy is written with another
   * indentation than the update writes, so that any write shows, even one of
   * the same sites.
   */
  const ORIGINAL = `${JSON.stringify({ about: RECORD_ABOUT, sites: CURRENT }, null, 2)}\n`;
  const runUpdate = (q, accepted, pieces) => {
    writeFileSync(COPY, ORIGINAL);
    const log = [];
    const result = updateRecord(q, pieces, COPY, new Set(accepted), (line) => log.push(line));
    const text = readFileSync(COPY, 'utf8');
    return { ...result, log, printed: log.filter((l) => l.startsWith('  ')), text, unchanged: text === ORIGINAL, copy: JSON.parse(text).sites };
  };
  /** A check of one update: `judge` returns null when the update did what it must, else what it did. */
  const updateCase = (label, edits, accepted, judge, pieces = PIECES) => {
    const built = overlayOf(edits);
    if (built.error) {
      check(label, false, `the mutant could not be built: ${built.error}`);
      return;
    }
    let r;
    try {
      r = runUpdate(appSource.withOverlay(built.overlay), accepted, pieces);
    } catch (e) {
      check(label, false, `the update threw: ${e && e.stack}`);
      return;
    }
    const problem = judge(r);
    check(label, problem === null, problem ?? '');
  };
  const said = (r) => `status ${r.status}; printed ${json(r.log)}`;
  const ALL_FLAGS = [...new Set(Object.values(ACCEPT_FLAGS))];

  updateCase('an update on an unchanged tree says that nothing differs and writes nothing', [], [],
    (r) => (r.status === 'nothing' && r.unchanged && r.differences.length === 0 && r.log.length === 1 && /nothing differs/.test(r.log[0]) ? null : said(r)));
  updateCase('…and writes nothing with every flag given either', [], ALL_FLAGS,
    (r) => (r.status === 'nothing' && r.unchanged ? null : said(r)));

  // A child changed: the footnote of the balance preview's card.
  const CHILD = [[BALANCE, '{localize(PREVIEW_FOOTNOTE)}</Text>\n    </Card>', '{localize(PREVIEW_TITLE)}</Text>\n    </Card>']];
  const firstCard = (CURRENT[BALANCE] ?? []).findIndex((site) => site.kind === 'card');
  updateCase('an update with only a child changed, and no flag, prints exactly that site and rewrites exactly that hash', CHILD, [], (r) => {
    if (r.status !== 'written') return said(r);
    if (r.printed.length !== 1 || !r.printed[0].startsWith(`  ${BALANCE} card 1 (View in BalanceChangePreview): children: `)) return `printed ${json(r.printed)}`;
    if (firstCard < 0) return 'the record holds no card of the balance preview';
    const expected = JSON.parse(json(CURRENT));
    expected[BALANCE][firstCard].children = r.copy[BALANCE]?.[firstCard]?.children;
    if (expected[BALANCE][firstCard].children === CURRENT[BALANCE][firstCard].children) return 'the hash of the site was not rewritten';
    return json(expected) === json(r.copy) ? null : 'the copy differs from the record elsewhere too';
  });

  // A value changed: Swap's gap 14 written as 16, under every Swap view.
  const GAP = [[SWAP_FILE, 'const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: 14 };', 'const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: 16 };']];
  const swapViews = (CURRENT[SWAP_FILE] ?? []).filter((site) => site.kind === 'container').length;
  updateCase('a changed gap is refused without --accept-style-changes: nothing is written and the refusal names the flag', GAP, [],
    (r) => (r.status === 'refused' && r.unchanged && r.log.some((l) => l.includes('--accept-style-changes')) ? null : said(r)));
  updateCase(`…with --accept-style-changes it is written, and every one of Swap's ${swapViews} views is printed with the old and the new value`, GAP, ['--accept-style-changes'],
    (r) => (r.status === 'written' && swapViews > 0 && r.printed.length === swapViews && r.printed.every((l) => l.startsWith(`  ${SWAP_FILE} container `) && l.endsWith(': style: gap 14 -> 16')) ? null : said(r)));
  updateCase('…and a changed gap is refused along with a changed child, when only children are accepted (the spacing cannot come in with the children)', [...CHILD, ...GAP], [],
    (r) => (r.status === 'refused' && r.unchanged && r.printed.length === swapViews + 1 ? null : said(r)));
  updateCase('…and refused when another kind of difference is accepted instead (--accept-attribute-changes)', GAP, ['--accept-attribute-changes'],
    (r) => (r.status === 'refused' && r.unchanged ? null : said(r)));

  // A site added: a new card in a function of its own, before the file's
  // card, so that the card already recorded moves from first to second.
  const ADDED = [[BALANCE, 'export function BalanceChangePreview({', 'function ExtraCard() {\n  return <Card layout={CARD}><Text>new</Text></Card>;\n}\n\nexport function BalanceChangePreview({']];
  updateCase('an added site is refused without --accept-sites-added-or-gone', ADDED, [],
    (r) => (r.status === 'refused' && r.unchanged && r.log.some((l) => l.includes('--accept-sites-added-or-gone')) ? null : said(r)));
  updateCase('…and with it is written and printed as one added site', ADDED, ['--accept-sites-added-or-gone'],
    (r) => (r.status === 'written' && r.printed.length === 1 && r.printed[0].startsWith(`  ${BALANCE} card 1 (View in ExtraCard): added: `)
      && (r.copy[BALANCE] ?? []).length === (CURRENT[BALANCE] ?? []).length + 1 ? null : said(r)));

  // A site gone: the balance preview's card drawn as a plain View.
  const GONE = [[BALANCE, '<Card layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.border }}>', '<View style={{ backgroundColor: theme.card, borderColor: theme.border }}>'], [BALANCE, '    </Card>\n  );\n}', '    </View>\n  );\n}']];
  updateCase('a removed site is refused without --accept-sites-added-or-gone', GONE, [],
    (r) => (r.status === 'refused' && r.unchanged && r.log.some((l) => l.includes('--accept-sites-added-or-gone')) ? null : said(r)));
  updateCase('…and with it is written and printed as one site gone', GONE, ['--accept-sites-added-or-gone'],
    (r) => (r.status === 'written' && r.printed.length === 1 && r.printed[0].startsWith(`  ${BALANCE} card (was 1) (View in BalanceChangePreview): gone: `)
      && (r.copy[BALANCE] ?? []).length === (CURRENT[BALANCE] ?? []).length - 1 ? null : said(r)));

  // An attribute dropped, and an element of another kind.
  const TAPS = [['src/screens/TokensScreen.tsx', '<Screen style={screenStyle(theme)} layout={CONTENT} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>', '<Screen style={screenStyle(theme)} layout={CONTENT} automaticallyAdjustKeyboardInsets>']];
  updateCase('a dropped attribute is refused without --accept-attribute-changes', TAPS, [],
    (r) => (r.status === 'refused' && r.unchanged && r.log.some((l) => l.includes('--accept-attribute-changes')) ? null : said(r)));
  updateCase('…and with it is written and printed with the old and the new text', TAPS, ['--accept-attribute-changes'],
    (r) => (r.status === 'written' && r.printed.length === 1 && r.printed[0].endsWith(': attributes: keyboardShouldPersistTaps "handled" -> (none)') ? null : said(r)));
  const KIND = [['src/screens/InboxScreen.tsx', '            <Pressable\n              key={entry.id}', '            <View\n              key={entry.id}'], ['src/screens/InboxScreen.tsx', '            </Pressable>', '            </View>']];
  updateCase('an element of another kind is refused without --accept-element-changes', KIND, [],
    (r) => (r.status === 'refused' && r.unchanged && r.log.some((l) => l.includes('--accept-element-changes')) ? null : said(r)));
  updateCase('…and with it is written and printed with the old and the new kind', KIND, ['--accept-element-changes'],
    (r) => (r.status === 'written' && r.printed.length === 1 && r.printed[0].includes(': element: tag "Pressable" -> "View"') ? null : said(r)));

  // A piece that misbehaves is never written, whatever is accepted.
  const refDropped = LOADED_MUTANTS.find(([, l]) => l === 'the ref not passed on');
  if (!refDropped) check('a site that cannot be read through Screen (the ref not passed on) is refused with every flag given', false, 'the mutant could not be built: it is not among the loaded mutants of the components');
  else {
    updateCase('a site that cannot be read through Screen (the ref not passed on) is refused with every flag given', [], ALL_FLAGS,
      (r) => (r.status === 'refused' && r.unchanged && r.differences.some((d) => d.difference === 'problem') ? null : said(r)), { ...PIECES, Screen: refDropped[2] });
  }

  // A site moved into a function of another name.
  const MOVED = [[BALANCE, 'export function BalanceChangePreview({', 'export function BalanceChangePreviewView({']];
  updateCase('a site moved into a function of another name is refused without --accept-element-changes', MOVED, [],
    (r) => (r.status === 'refused' && r.unchanged && r.log.some((l) => l.includes('--accept-element-changes')) ? null : said(r)));
  updateCase('…and with it is written and printed with the old and the new function', MOVED, ['--accept-element-changes'],
    (r) => (r.status === 'written' && r.printed.length === 1 && r.printed[0].endsWith(': element: within "BalanceChangePreview" -> "BalanceChangePreviewView"') ? null : said(r)));

  // A site replaced by an unrelated one in the same place: another element,
  // in another function, with other attributes, another style and other
  // children. It is paired with the site it replaces and printed as changed
  // in each kind, so it needs the flag of every kind that differs; the flag
  // for sites added or gone does not accept it.
  const REPLACED = [
    [BALANCE, "import type { CardLayout } from '../ui/card-style';", "import { cardStyle, type CardLayout } from '../ui/card-style';"],
    [BALANCE, 'export function BalanceChangePreview({', 'export function OtherPanel({'],
    [BALANCE, '<Card layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.border }}>', '<Pressable onPress={onOther} style={[cardStyle({ borderRadius: 3, padding: 5, gap: 7 }), { opacity: 0.5 }]}>'],
    [BALANCE, '{localize(PREVIEW_FOOTNOTE)}</Text>\n    </Card>', '{localize(PREVIEW_TITLE)}</Text>\n    </Pressable>'],
  ];
  const ELEMENT_ATTRIBUTES_STYLE = ['--accept-element-changes', '--accept-attribute-changes', '--accept-style-changes'];
  updateCase('a site replaced by an unrelated one is printed as one site changed in its element, attributes, style and children (not as one gone and one added)', REPLACED, ELEMENT_ATTRIBUTES_STYLE,
    (r) => (json(r.differences.map((d) => d.difference)) === json(['element', 'attributes', 'style', 'children'])
      && r.differences.every((d) => d.line.startsWith(`${BALANCE} card 1 (Pressable in OtherPanel): `)) ? null : said(r)));
  updateCase('…is refused with children only (no flag)', REPLACED, [], (r) => (r.status === 'refused' && r.unchanged ? null : said(r)));
  updateCase('…is refused with --accept-sites-added-or-gone alone', REPLACED, ['--accept-sites-added-or-gone'], (r) => (r.status === 'refused' && r.unchanged ? null : said(r)));
  for (const left of ELEMENT_ATTRIBUTES_STYLE) {
    const given = [...ELEMENT_ATTRIBUTES_STYLE.filter((f) => f !== left), '--accept-sites-added-or-gone'];
    updateCase(`…is refused with every other flag but ${left}, and the refusal names it`, REPLACED, given,
      (r) => (r.status === 'refused' && r.unchanged && r.log.some((l) => l.startsWith('refused:') && l.includes(left)) ? null : said(r)));
  }
  updateCase('…and is written with the flags of element, attributes and style', REPLACED, ELEMENT_ATTRIBUTES_STYLE, (r) => (r.status === 'written' ? null : said(r)));

  // The command as the command line runs it (runUpdateCommand): the flags
  // typed are the flags accepted, an unknown flag is refused before anything
  // is read, and the exit code says whether the record was refused.
  /** One run of a command function on an overlay and a fresh copy: { code, log, unchanged }. */
  const commandCase = (label, edits, args, judge, command = runUpdateCommand) => {
    const built = overlayOf(edits);
    if (built.error) {
      check(label, false, `the mutant could not be built: ${built.error}`);
      return;
    }
    if (typeof command !== 'function') {
      check(label, false, `the mutant could not be built: ${command && command.error}`);
      return;
    }
    let r;
    try {
      writeFileSync(COPY, ORIGINAL);
      const log = [];
      const code = command(args, appSource.withOverlay(built.overlay), PIECES, COPY, (line) => log.push(line));
      const text = readFileSync(COPY, 'utf8');
      r = { code, log, unchanged: text === ORIGINAL, copy: JSON.parse(text).sites };
    } catch (e) {
      check(label, false, `the command threw: ${e && e.stack}`);
      return;
    }
    const problem = judge(r);
    check(label, problem === null, problem ?? '');
  };
  const ran = (r) => `exit ${r.code}; printed ${json(r.log)}`;
  const COMMAND_CASES = [
    ['the command: a misspelt flag exits 1, names the flag and writes nothing, even when only children differ', CHILD, ['--update-record', '--accept-style-change'],
      (r) => (r.code === 1 && r.unchanged && r.log.length === 1 && r.log[0].includes('unknown flag(s) --accept-style-change;') ? null : ran(r))],
    ['the command: a changed gap with --update-record alone is refused with exit 1', GAP, ['--update-record'],
      (r) => (r.code === 1 && r.unchanged && r.log.some((l) => l.includes('--accept-style-changes')) ? null : ran(r))],
    ['the command: a changed gap with --update-record --accept-style-changes is written with exit 0', GAP, ['--update-record', '--accept-style-changes'],
      (r) => (r.code === 0 && !r.unchanged && json(r.copy[SWAP_FILE]) !== json(CURRENT[SWAP_FILE]) ? null : ran(r))],
    ['the command: a site added with --update-record alone is refused with exit 1', ADDED, ['--update-record'],
      (r) => (r.code === 1 && r.unchanged ? null : ran(r))],
    ['the command: a child changed with --update-record alone is written with exit 0', CHILD, ['--update-record'],
      (r) => (r.code === 0 && !r.unchanged ? null : ran(r))],
    ['the command: nothing differs, exit 0 and nothing written', [], ['--update-record'],
      (r) => (r.code === 0 && r.unchanged && r.log.length === 1 && /nothing differs/.test(r.log[0]) ? null : ran(r))],
  ];
  for (const [label, edits, args, judge] of COMMAND_CASES) commandCase(label, edits, args, judge);

  // Mutants of runUpdateCommand, built from this file's own text of the
  // function, each run through the cases above: at least one must fail.
  const SELF = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  /** runUpdateCommand with `from` replaced by `to` in its text: the function, or { error }. */
  const commandMutant = (from, to) => {
    const start = SELF.indexOf('function runUpdateCommand(');
    const end = start < 0 ? -1 : SELF.indexOf('\n}\n', start);
    if (start < 0 || end < 0) return { error: 'runUpdateCommand not found in this file' };
    const text = SELF.slice(start, end + 2);
    if (!text.includes(from)) return { error: `mutation anchor not found in runUpdateCommand: ${from}` };
    try {
      return new Function('updateFlags', 'updateRecord', 'KNOWN_FLAGS', `${text.replace(from, to)}\nreturn runUpdateCommand;`)(updateFlags, updateRecord, KNOWN_FLAGS);
    } catch (e) {
      return { error: `the mutant does not load: ${e && e.message}` };
    }
  };
  /** Whether a command function fails at least one of COMMAND_CASES (checked quietly). */
  const failsACase = (command) => COMMAND_CASES.some(([, edits, args, judge]) => {
    const built = overlayOf(edits);
    if (built.error) return false;
    try {
      writeFileSync(COPY, ORIGINAL);
      const log = [];
      const code = command(args, appSource.withOverlay(built.overlay), PIECES, COPY, (line) => log.push(line));
      const text = readFileSync(COPY, 'utf8');
      return judge({ code, log, unchanged: text === ORIGINAL, copy: JSON.parse(text).sites }) !== null;
    } catch {
      return true;
    }
  });
  const unchangedCopy = commandMutant('', '');
  check('the text of runUpdateCommand read from this file, unmutated, passes every case above (so a mutant fails by its mutation alone)',
    typeof unchangedCopy === 'function' && !failsACase(unchangedCopy), unchangedCopy.error ?? '');
  const COMMAND_MUTANTS = [
    ['the flags typed not passed on (nothing accepted)', 'updateRecord(q, pieces, file, accepted, log)', 'updateRecord(q, pieces, file, new Set(), log)'],
    ['a style change accepted without its flag', 'const { accepted, unknown } = updateFlags(args);', "const { accepted, unknown } = updateFlags(args);\n  accepted.add('--accept-style-changes');"],
    ['an unknown flag not refused', 'if (unknown.length > 0) {', 'if (false) {'],
    ['exit 0 on a refusal', "return status === 'refused' ? 1 : 0;", 'return 0;'],
    ['exit 1 when nothing differs', "return status === 'refused' ? 1 : 0;", "return status === 'written' ? 0 : 1;"],
  ];
  for (const [label, from, to] of COMMAND_MUTANTS) {
    const fn = commandMutant(from, to);
    if (typeof fn !== 'function') check(`mutant caught (the command): ${label}`, false, `the mutant could not be built: ${fn.error}`);
    else check(`mutant caught (the command): ${label}`, failsACase(fn));
  }

  // The command line itself, started as a child process on copies of the
  // record (named by RECORD_FILE_ENV), so that what is typed is shown to reach
  // runUpdateCommand. The tree is the real one; the copy is made to differ
  // from it instead: a style value or a hash of children changed in the copy.
  const childCopy = (change) => {
    const sites = JSON.parse(json(CURRENT));
    change(sites);
    return `${JSON.stringify({ about: RECORD_ABOUT, sites }, null, 2)}\n`;
  };
  const swapFirst = (CURRENT[SWAP_FILE] ?? []).findIndex((site) => site.kind === 'container' && site.style?.[0]?.known?.gap === 14);
  const STYLE_COPY = swapFirst < 0 ? null : childCopy((sites) => {
    sites[SWAP_FILE][swapFirst].style[0].known.gap = 15;
  });
  const CHILD_COPY = firstCard < 0 ? null : childCopy((sites) => {
    sites[BALANCE][firstCard].children = '0 chars, sha256 0';
  });
  const commandLine = (label, copyText, args, judge) => {
    if (copyText === null) {
      check(label, false, 'the mutant could not be built: the site to change in the copy is not in the tree');
      return;
    }
    const file = join(DIR, 'record-copy-command-line.json');
    writeFileSync(file, copyText);
    const run = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), ...args], {
      cwd: APP_ROOT, encoding: 'utf8', env: { ...process.env, [RECORD_FILE_ENV]: file }, timeout: 120_000,
    });
    const text = readFileSync(file, 'utf8');
    const r = { code: run.status, out: `${run.stdout}${run.stderr}`, unchanged: text === copyText, now: text === recordText(CURRENT) };
    const problem = judge(r);
    check(label, problem === null, problem ?? '');
  };
  const shownRun = (r) => `exit ${r.code}; printed ${json(r.out.slice(0, 600))}`;
  commandLine('the command line: --update-record with a style value differing is refused with exit 1, names --accept-style-changes and writes nothing', STYLE_COPY, ['--update-record'],
    (r) => (r.code === 1 && r.unchanged && r.out.includes('--accept-style-changes') && r.out.includes('style: gap 15 -> 14') ? null : shownRun(r)));
  commandLine('the command line: --update-record --accept-style-changes writes the record of the tree with exit 0', STYLE_COPY, ['--update-record', '--accept-style-changes'],
    (r) => (r.code === 0 && r.now ? null : shownRun(r)));
  commandLine('the command line: a misspelt flag exits 1, names it and writes nothing, even when only children differ', CHILD_COPY, ['--update-record', '--accept-style-change'],
    (r) => (r.code === 1 && r.unchanged && r.out.includes('unknown flag(s) --accept-style-change;') ? null : shownRun(r)));

  // A long attribute changed: a sentence of Home's list header, which the
  // FlatList gets as its ListHeaderComponent (thousands of characters).
  const HEADER = [['src/screens/HomeScreen.tsx', "${tx('Warning:')} ${t('home.delegation.line'", "${tx('Caution:')} ${t('home.delegation.line'"]];
  /** Whether a printed ListHeaderComponent change reads as it must: both lengths and hashes, and only the changed word with its context. */
  const longOk = (text) => {
    const m = /^ListHeaderComponent (\d+) characters, sha256 [0-9a-f]{64} -> (\d+) characters, sha256 [0-9a-f]{64}; they differ from character \d+: …"((?:[^"\\]|\\.)*)"\["Warning"\]"((?:[^"\\]|\\.)*)"… -> …"((?:[^"\\]|\\.)*)"\["Caution"\]"((?:[^"\\]|\\.)*)"…$/.exec(text ?? '');
    // Forty characters of shared text on each side of the stretch, the same on both sides of the arrow.
    const context = (quoted) => JSON.parse(`"${quoted}"`);
    return m !== null && Number(m[1]) > 1000 && Number(m[2]) > 1000 && text.length < 450
      && context(m[3]).length === 40 && context(m[4]).length === 40 && m[3] === m[5] && m[4] === m[6];
  };
  /** Whether Tokens' dropped keyboardShouldPersistTaps reads whole, as a short attribute must. */
  const shortOk = (text) => text === 'keyboardShouldPersistTaps "handled" -> (none)';
  updateCase('a long attribute changed (a sentence of Home\'s list header) is printed as both lengths and hashes and only the stretch that differs, with its context, and refused without --accept-attribute-changes', HEADER, [], (r) => {
    const head = '  src/screens/HomeScreen.tsx container 1 (FlatList in HomeScreen): attributes: ';
    const line = r.printed[0] ?? '';
    return r.status === 'refused' && r.printed.length === 1 && line.startsWith(head) && longOk(line.slice(head.length)) ? null : `${said(r)} (${line.length} characters)`;
  });

  // The printer's mutants, built from this file's own text of changedText
  // and run on the old and new text of the two attributes above.
  /** The old and the new text of one attribute that an overlay changes: [old, new], or { error }. */
  const changedPair = (edits, rel, attribute) => {
    const built = overlayOf(edits);
    if (built.error) return { error: built.error };
    const now = treeSites(appSource.withOverlay(built.overlay), PIECES)[rel] ?? [];
    const k = now.findIndex((x, i) => x.attributes?.[attribute] !== CURRENT[rel]?.[i]?.attributes?.[attribute]);
    return k < 0 ? { error: `${attribute} of ${rel} is not changed by the overlay` } : [CURRENT[rel][k].attributes[attribute], now[k].attributes[attribute]];
  };
  let LONG_PAIR;
  let SHORT_PAIR;
  try {
    LONG_PAIR = changedPair(HEADER, 'src/screens/HomeScreen.tsx', 'ListHeaderComponent');
    SHORT_PAIR = changedPair(TAPS, 'src/screens/TokensScreen.tsx', 'keyboardShouldPersistTaps');
  } catch (e) {
    LONG_PAIR = { error: `threw: ${e && e.message}` };
    SHORT_PAIR = LONG_PAIR;
  }
  /** changedText with `from` replaced by `to` in its text: whether it still prints both attributes as it must (false is a mutant caught), or { error }. */
  const printerHolds = (from, to) => {
    if (!Array.isArray(LONG_PAIR) || !Array.isArray(SHORT_PAIR)) return { error: (LONG_PAIR.error ?? SHORT_PAIR.error) };
    const start = SELF.indexOf('function changedText(');
    const end = start < 0 ? -1 : SELF.indexOf('\n}\n', start);
    if (start < 0 || end < 0) return { error: 'changedText not found in this file' };
    const text = SELF.slice(start, end + 2);
    if (!text.includes(from)) return { error: `mutation anchor not found in changedText: ${from}` };
    try {
      const fn = new Function(`${text.replace(from, to)}\nreturn changedText;`)();
      return longOk(fn('ListHeaderComponent', ...LONG_PAIR, createHash)) && shortOk(fn('keyboardShouldPersistTaps', ...SHORT_PAIR, createHash));
    } catch (e) {
      return { error: `the mutant does not run: ${e && e.message}` };
    }
  };
  const realPrinter = printerHolds('', '');
  check('the text of changedText read from this file, unmutated, prints both attributes as they must be printed (so a mutant fails by its mutation alone)', realPrinter === true, json(realPrinter));
  const TEXT_MUTANTS = [
    ['every text printed whole, however long', 'if (a.length <= LONG && b.length <= LONG) return', 'if (true) return'],
    ['every text cut, however short', 'if (a.length <= LONG && b.length <= LONG) return', 'if (false) return'],
    ['the shared start not cut (the stretch printed from the first character)', 'while (start < a.length && start < b.length && a[start] === b[start]) start += 1;', ''],
    ['the shared end not cut (the stretch printed to the last character)', 'while (tail < a.length - start && tail < b.length - start && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;', ''],
    ['no hash printed', "${t.length} characters, sha256 ${hash('sha256').update(t).digest('hex')}", '${t.length} characters'],
    ['no context around the stretch', 'const before = a.slice(Math.max(0, start - CONTEXT), start);', "const before = '';"],
  ];
  for (const [label, from, to] of TEXT_MUTANTS) {
    const holds = printerHolds(from, to);
    if (holds !== true && holds !== false) check(`mutant caught (printing an attribute): ${label}`, false, `the mutant could not be built: ${holds.error}`);
    else check(`mutant caught (printing an attribute): ${label}`, holds === false);
  }

  // The flags.
  const typo = updateFlags(['--update-record', '--accept-style-change']);
  check('a flag that is not one of the update\'s is named (so a misspelt flag never passes for none)', json(typo.unknown) === json(['--accept-style-change']) && typo.accepted.size === 0, json(typo.unknown));
  const both = updateFlags(['--update-record', '--accept-style-changes', '--accept-sites-added-or-gone']);
  check('…and the update\'s own flags are read as accepted', both.unknown.length === 0 && both.accepted.has('--accept-style-changes') && both.accepted.has('--accept-sites-added-or-gone') && both.accepted.size === 2, json([...both.accepted]));
}

console.log('check-ui-containers: mutants of the screens, the tokens and the pieces, each caught against the record');
/** A tree mutant: edits [file, from, to] (each anchor must be found), checked by the site rule. */
function treeMutant(label, edits, { tokens = TOKENS, pieces = PIECES } = {}) {
  const overlay = {};
  for (const [rel, from, to] of edits) {
    let text;
    try {
      text = overlay[rel] ?? appSource.text(rel);
    } catch (e) {
      check(`mutant caught: ${label}`, false, `the mutant could not be built: ${e && e.message}`);
      return;
    }
    if (!text.includes(from)) {
      check(`mutant caught: ${label}`, false, `the mutant could not be built: mutation anchor not found in ${rel}: ${from}`);
      return;
    }
    overlay[rel] = text.replace(from, to);
  }
  const problems = guarded(() => siteProblems(appSource.withOverlay(overlay), pieces, tokens));
  check(`mutant caught: ${label}`, problems.length > 0 && !problems.some((p) => p.startsWith('the rule threw')), problems.length === 0 ? 'no difference found' : problems[0]);
}
// Each kind of difference the rule must see: a value changed, a token
// named for another value, a property of the element dropped or added, a
// spread dropped, an element of another kind, a child moved out of the
// container, another key, a colour changed, a shared layout changed.
const SWAP = 'src/screens/SwapScreen.tsx';
const TREE_MUTANTS = [
  ['a value changed: Swap\'s gap 14 written as 16', [[SWAP, 'const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: 14 };', 'const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: 16 };']]],
  ['a token named for another value: ColdSign\'s padding 16 (space.lg) named as layout.gutterForm (24)', [['src/screens/ColdSignScreen.tsx', 'const CONTENT: ScreenLayout = { padding: space.lg,', 'const CONTENT: ScreenLayout = { padding: layout.gutterForm,']]],
  ['a value changed in a list\'s style: Activity\'s list no longer grows', [['src/screens/ActivityScreen.tsx', 'gap: 10, flexGrow: 1 });', 'gap: 10 });']]],
  ['a shared layout changed: the confirm screens\' gap 14 to 12', [['src/ui/confirm-styles.ts', 'export const confirmContent: ScreenLayout = { padding: space.lg, gap: 14,', 'export const confirmContent: ScreenLayout = { padding: space.lg, gap: 12,']]],
  ['a shared card changed: the recovery cards\' padding 12 to 14', [['src/components/RecoveryViews.tsx', 'export const recoveryCard: CardLayout = { borderRadius: radius.lg, padding: space.md,', 'export const recoveryCard: CardLayout = { borderRadius: radius.lg, padding: 14,']]],
  ['a property of the element dropped: Tokens\' scroll without keyboardShouldPersistTaps', [['src/screens/TokensScreen.tsx', '<Screen style={screenStyle(theme)} layout={CONTENT} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>', '<Screen style={screenStyle(theme)} layout={CONTENT} automaticallyAdjustKeyboardInsets>']]],
  ['a property of the element dropped: Approvals\' list without its refresh control', [['src/screens/ApprovalsScreen.tsx', '<Screen style={screenStyle(theme)} layout={CONTENT} refreshControl={refreshControl}>', '<Screen style={screenStyle(theme)} layout={CONTENT}>']]],
  ['a property dropped: Receive\'s scroll without the screen background', [['src/screens/ReceiveScreen.tsx', '<Screen style={screenStyle(theme)} layout={CONTENT}>', '<Screen layout={CONTENT}>']]],
  ['a property added: a test id on Receive\'s scroll', [['src/screens/ReceiveScreen.tsx', '<Screen style={screenStyle(theme)} layout={CONTENT}>', '<Screen style={screenStyle(theme)} layout={CONTENT} testID="receive">']]],
  ['a spread dropped: a Swap success view without NOTE_VIEW_SCROLL_PROPS', [[SWAP, '<Screen style={screenStyle(theme)} layout={CONTENT} {...NOTE_VIEW_SCROLL_PROPS}>', '<Screen style={screenStyle(theme)} layout={CONTENT}>']]],
  ['another key: Staking\'s success view keyed as the form', [['src/screens/StakingScreen.tsx', '<Screen key="staking-success"', '<Screen key="staking-form"']]],
  ['an element of another kind: Inbox\'s pressable card drawn as a View', [['src/screens/InboxScreen.tsx', '            <Pressable\n              key={entry.id}', '            <View\n              key={entry.id}'], ['src/screens/InboxScreen.tsx', '            </Pressable>', '            </View>']]],
  ['an element of another kind: the balance preview\'s card drawn as a Pressable with the same style', [['src/components/BalanceChangePreview.tsx', '<Card layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.border }}>', '<Pressable style={[cardStyle(CARD), { backgroundColor: theme.card, borderColor: theme.border }]}>'], ['src/components/BalanceChangePreview.tsx', '    </Card>', '    </Pressable>'], ['src/components/BalanceChangePreview.tsx', "import type { CardLayout } from '../ui/card-style';", "import { cardStyle, type CardLayout } from '../ui/card-style';"]]],
  ['a child moved out of the container: NFT detail\'s last note after its scroll', [['src/screens/NftDetailScreen.tsx', "        are shown as plain text; nothing in them is opened or run.</T>\n      </Text>\n    </Screen>", "        are shown as plain text; nothing in them is opened or run.</T>\n      </Text>\n    </Screen>\n    </>"], ['src/screens/NftDetailScreen.tsx', "      <Text style={[styles.hint, { color: theme.textMuted }]}>\n        <T>Names, descriptions and images are set by the NFT&apos;s creator and", "    </Screen>\n      <Text style={[styles.hint, { color: theme.textMuted }]}>\n        <T>Names, descriptions and images are set by the NFT&apos;s creator and"]]],
  ['a card\'s colour changed: the balance preview\'s border drawn in the accent colour', [['src/components/BalanceChangePreview.tsx', '<Card layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.border }}>', '<Card layout={CARD} style={{ backgroundColor: theme.card, borderColor: theme.accent }}>']]],
  ['a card style handed to a component without its border: Guardians\' readiness card given the layout itself', [['src/screens/GuardiansScreen.tsx', 'style={cardStyle(recoveryCard)}', 'style={recoveryCard}']]],
  ['a site moved into a function of another name: the balance preview\'s card in BalanceChangePreviewView', [['src/components/BalanceChangePreview.tsx', 'export function BalanceChangePreview({', 'export function BalanceChangePreviewView({']]],
  ['the content container\'s background dropped from the imported key\'s reveal', [['src/components/ImportedKeyReveal.tsx', '<Screen layout={CONTENT} contentContainerStyle={{ backgroundColor: theme.background }}>', '<Screen layout={CONTENT}>']]],
];
for (const [label, edits] of TREE_MUTANTS) treeMutant(label, edits);
const TOKEN_MUTANTS = [
  ['layout.gutterForm', 16], ['layout.gutterList', 24], ['layout.bottomInset', 40], ['layout.cardGap', 10], ['radius.lg', 14], ['radius.md', 12], ['space.md', 14], ['space.xl', 20],
];
for (const [token, value] of TOKEN_MUTANTS) {
  const tokens = JSON.parse(JSON.stringify({ ...TOKENS }));
  const [group, key] = token.split('.');
  if (!tokens[group] || !Object.hasOwn(tokens[group], key)) {
    check(`mutant caught: the token ${token} changed to ${value} under the screens`, false, `the mutant could not be built: no token ${token}`);
    continue;
  }
  tokens[group][key] = value;
  treeMutant(`the token ${token} changed to ${value} under the screens (tokens read as loaded)`, [], { tokens });
}
/** The mutants of the components that the sites must see too. */
const SEEN_AT_SITES = ['the refresh control not passed on', 'the ref not passed on', 'the layout\'s gap dropped on the way', 'the caller\'s contentContainerStyle dropped',
  'the caller\'s style put before the card\'s', 'onLayout not passed on', 'React Native\'s ScrollView instead of the app\'s'];
for (const label of SEEN_AT_SITES) {
  const found = LOADED_MUTANTS.find(([, l]) => l === label);
  if (!found) {
    check(`mutant caught: ${label}, seen at the sites`, false, 'the mutant could not be built: it is not among the loaded mutants of the components');
    continue;
  }
  const [piece, , fn] = found;
  treeMutant(`${piece}: ${label}, seen at the sites`, [], { pieces: { ...PIECES, [piece]: fn } });
}

check('the record itself was not written by this run (every update above wrote a copy)', readFileSync(FIXTURE_FILE, 'utf8') === FIXTURE_TEXT);

console.log('');
console.log(`check-ui-containers: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
