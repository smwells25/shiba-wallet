// Entirely OFFLINE: the shared Screen and Card pieces (app/src/ui/Screen.tsx,
// Card.tsx and their pure style functions in screen-style.ts and
// card-style.ts), and every screen whose content container or cards they
// draw, held to a record of the tree before the pieces existed.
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
//      before (fixtures/ui-containers-before.json): after a Screen or Card is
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
//      text as before.
//
// Each rule is shown to catch planted mutants: of the functions, of the
// components, of the screens (an overlay of the tree; no file is written) and
// of the tokens. A mutant that cannot be built is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-ui-containers.mjs
//
// The record was taken from the tree before the pieces existed with
//   node scripts/check-ui-containers.mjs --record <the app folder of that tree>
// which reads only that folder (its sources and its theme-tokens.ts); running
// it again on a checkout of the same commit gives the same file.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { APP_ROOT, appSource, createSourceQuery } from './source-query.mjs';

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
 * functions as loaded (null while recording the tree before they existed), a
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
      if (ctx.fns === null || args.some(isOpaque)) return { [OPAQUE]: ctx.q.normalized(n) };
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
// Recording the tree before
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

const recordAt = process.argv.indexOf('--record');
if (recordAt >= 0) {
  const appFolder = resolve(process.argv[recordAt + 1] ?? '');
  const q = createSourceQuery({ root: appFolder });
  const tokens = await import(pathToFileURL(join(appFolder, TOKENS_REL)).href);
  const ctx = makeContext(q, tokens, null);
  const sites = readSites(ctx, () => {
    throw new Error('recording: the tree already draws Screen or Card');
  });
  const all = Object.values(sites).flat();
  writeFileSync(FIXTURE_FILE, `${JSON.stringify({ about: 'Every element of the app whose content container or style was a stylesheet entry named content, list or card, file by file in source order, before the shared Screen and Card pieces existed: its tag, the functions it sits in, its other attributes and spreads as source text, its children as source text, and its style as check-ui-containers.mjs reads it. Recorded with `node scripts/check-ui-containers.mjs --record <app folder of that tree>`.', sites }, null, 1)}\n`);
  console.log(`recorded ${FIXTURE_FILE}: ${all.filter((s) => s.kind === 'container').length} container sites and ${all.filter((s) => s.kind === 'card').length} card sites in ${Object.keys(sites).length} files`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Compiling and loading the components (or a mutant of one)
// ---------------------------------------------------------------------------

const BEFORE = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')).sites;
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

/** The differences between the sites of a tree and the record before: [problem]. */
function siteProblems(q, pieces, tokens = TOKENS, fns = REAL_FNS) {
  const ctx = makeContext(q, tokens, fns);
  const now = readSites(ctx, expanderOf(pieces));
  const out = [];
  for (const rel of [...new Set([...Object.keys(BEFORE), ...Object.keys(now)])].sort()) {
    const was = BEFORE[rel] ?? [];
    const is = now[rel] ?? [];
    for (const kind of ['container', 'card']) {
      const a = was.filter((s) => s.kind === kind);
      const b = is.filter((s) => s.kind === kind);
      if (a.length !== b.length) out.push(`${rel}: ${b.length} ${kind} sites, ${a.length} before`);
      for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
        const where = `${rel} ${kind} ${i + 1} (${a[i].tag} in ${a[i].within || 'the file'})`;
        if (b[i].problems) out.push(`${where}: ${b[i].problems.join('; ')}`);
        for (const field of ['tag', 'within', 'attributes', 'spreads', 'children', 'style']) {
          if (json(a[i][field]) !== json(b[i][field])) out.push(`${where}: ${field} is ${json(b[i][field])}, before ${json(a[i][field])}`);
        }
      }
    }
  }
  return out;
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
// 3. The sites against the record before
// ---------------------------------------------------------------------------

console.log('check-ui-containers: every content container and card of the app against the record before the pieces');
const PIECES = { Screen: realScreen.fn, Card: realCard.fn };
/** A rule's problems, or the error it threw as its one problem. */
const guarded = (rule) => {
  try {
    return rule();
  } catch (e) {
    return [`the rule threw: ${e && e.stack}`];
  }
};
const beforeCounts = (kind) => Object.values(BEFORE).flat().filter((s) => s.kind === kind).length;
check(`the record holds the sites before the pieces: ${beforeCounts('container')} content containers and ${beforeCounts('card')} cards in ${Object.keys(BEFORE).length} files, none drawn by a piece`,
  beforeCounts('container') > 100 && beforeCounts('card') > 50 && Object.values(BEFORE).flat().every((s) => !/^\(/.test(s.tag) && s.tag !== 'Screen' && s.tag !== 'Card'),
  `${beforeCounts('container')} and ${beforeCounts('card')}`);
const realSites = PIECES.Screen && PIECES.Card ? guarded(() => siteProblems(appSource, PIECES)) : ['the components could not be loaded'];
check('every content container and card is drawn as before: the same kind of element, in the same function, with the same attributes, spreads and children, and a style that resolves key for key to the same values (tokens and the pure functions as loaded; Screen and Card expanded through the compiled components)',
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
 * The styles that stay, each with the reason: the sheet of WalletConnect's
 * approval sheet and the account switcher are not part of this change, and
 * Home, Send and Settings are converted on their own.
 */
const STYLES_LEFT = [
  'src/components/AccountSwitcher.tsx#styles.list',
  'src/components/WcApprovalSheet.tsx#styles.card',
  'src/components/WcApprovalSheet.tsx#styles.content',
  'src/screens/HomeScreen.tsx#styles.card',
  'src/screens/HomeScreen.tsx#styles.list',
  'src/screens/SendScreen.tsx#styles.content',
  'src/screens/settings/styles.ts#styles.content',
];
{
  const left = guarded(() => stylesLeft(appSource));
  check(`the only content, list and card styles left in a stylesheet are the ${STYLES_LEFT.length} of the approval sheet, the account switcher, Home, Send and Settings; every other screen draws them with Screen, Card, screenContentStyle or cardStyle`,
    json(left) === json(STYLES_LEFT), json(left));
  const withCard = appSource.withOverlay({ 'src/screens/StakingViews.tsx': appSource.text('src/screens/StakingViews.tsx').replace('const styles = StyleSheet.create({\n', 'const styles = StyleSheet.create({\n  card: { borderRadius: 12, borderWidth: 1, padding: 14, gap: 8 },\n') });
  const found = guarded(() => stylesLeft(withCard));
  check('mutant caught: a card style written into a converted screen\'s stylesheet again', json(found) !== json(STYLES_LEFT) && found.includes('src/screens/StakingViews.tsx#styles.card'), json(found));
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

console.log('');
console.log(`check-ui-containers: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
