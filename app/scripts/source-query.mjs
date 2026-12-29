// A helper for the check suites (not a suite): questions about the app's
// source asked by its STRUCTURE, not by its exact text.
//
// Node cannot render a React Native screen, so many checks read a screen's
// source. A check that looks for an exact line fails when the code is only
// reformatted or moved, and a check that says "this text does not mention X"
// keeps passing when X moves into a helper file. This module parses the
// sources with the TypeScript compiler API of the app's own installed
// TypeScript (app/node_modules/typescript) and answers:
//
//   parse(rel)                      the cached syntax tree of one file
//   findFunction(rel, name, opts)   a function declaration, `const name = (...) => ...`,
//                                   `const name = function ...`, or `const name =
//                                   useCallback(fn, deps)` (also memo and forwardRef);
//                                   throws when it is missing or ambiguous
//   findExported(rel, name)         the function a module exports under a name, also when
//                                   it is defined in another file behind re-exports
//                                   (`export { x } from`, `export *`, an import exported
//                                   again); reach, reachCheckRows, movedCallMutants and
//                                   boundaryRow take it as their entry with { exported: true }
//   calls(fn) / callsInOrder(fn)    the calls inside a function, in the order they
//                                   appear in the text, plain (`signWith`) and member
//                                   (`importedKeyVault.read`) calls
//   reach(rel, name, opts)          every name a function can reach by calls (and, by
//                                   default, by passing a function on), following
//                                   functions of the same file and named, default and
//                                   namespace imports of relative files; with the path
//                                   by which each name was first reached, and the list
//                                   of calls and references it recorded and did NOT
//                                   follow, each with its place and the reason
//   reachModule(rel, opts)          the same with a whole file as the entry
//   cannotHide(entry, opts)         the shared rule by which a check leaves a not-followed
//                                   place out of its list (it plainly cannot hide a call
//                                   into the app); definedMemberNames() supports it
//   importClosure(rel)              the files and packages loading a file loads at run time
//   dynamicLoads(rel)               the import() and require() calls of one file
//   scriptsNotScanned(dir)          the .js/.jsx/.mjs/.cjs files a scan of .ts/.tsx files misses
//   namesIn(rel) / usesOf(rel, n)   the identifiers and strings of a file's code; every use
//                                   of one name, by kind (called, member, argument, value)
//   withCallInjected(rel, fn, …)    a file's text with a statement put first in a function
//   movedCallMutants(q, spec)       the overlays of the mutants such a check must catch: a
//                                   forbidden call moved into a new file and called, called
//                                   under another name, or handed on as a value
//   reachAudit(result, rules)       the verdict of a "nothing forbidden is reachable"
//                                   check: what forbidden name was reached and how,
//                                   and which not-followed places are new or gone
//                                   compared with the list the check expects
//   imports(rel)                    the import declarations of a file
//   importRuleRows(q, spec)         the rows of a check that a folder takes from given packages,
//                                   folders and files only the names a list allows (imports,
//                                   re-exports, bare and dynamic loads, types included), with
//                                   the mutants the rule must catch
//   jsxElements(rel, tag)           every JSX element of that tag, with its attributes
//                                   (name to normalized expression text), its spreads,
//                                   its line and the function it sits in
//   jsxElementsIn(dir, tag)         the same over every source file under a folder
//   jsxElementsWithin(el, tag)      the elements of a tag inside another element
//   parentElement(el, opts)         the JSX element that contains another; with { throughLocal: true }
//                                   seen through a component of the same file that wraps its
//                                   children (localWrapper(rel, tag) says which tags are such)
//   scanTree(dir, visit)            every .ts and .tsx file under a folder
//   catalogText(key, lang, params)  the sentence a string-table key shows (src/i18n/en.ts and
//                                   es.ts read by structure, with the app's English fallback);
//                                   catalogEntry, and the inverses catalogKeys (exact text)
//                                   and catalogMatches (a sentence with its placeholders filled)
//   styleLiterals(paths, opts)      every style object that sets a size property (fontSize,
//                                   lineHeight, fontWeight, padding*, margin*, gap, radii) to
//                                   a literal; colourLiterals(paths, opts) every colour literal;
//                                   literalSummary and countBaselineRows report and pin them
//
// Paths are POSIX paths relative to the root (for the default instance, the
// app folder: 'src/components/WcApprovalSheet.tsx'). A query can also be made
// over source texts held in memory (`files`), or over the real files with some
// of them replaced (`overlay`), so a check can run against a mutated copy of
// the tree without writing a file.
//
// What it does not do: it has no type checker, so a call through an object
// whose type only the checker knows (`controller.beginApproval()`, a value
// returned by a hook) is recorded by name but not followed; a function that
// arrives as a parameter, or from a hook or a call whose value this helper
// cannot see (contextValueOfHook says which values it can see), is a leaf.
// Two compositions of hooks are seen through (see forwardedFunctions): a
// name taken by destructuring from a call, with arguments, of a React hook
// (named use…) that makes the object it returns (`const { go } = useParts({ save })`),
// and a destructured parameter of a top-level function that is only ever
// called directly, each call given an object literal (`function
// useParts({ save })`: save is what every call passes).
// A member assigned after the value was made (`thing.go = other` after
// `const thing = useThing()`, or after `const thing = { go }`) is not seen: a
// call of `thing.go()` is followed to the function the object literal names,
// for a value a function makes as for an object literal held in a const.
// Package imports are never followed. A check that must hold through such a
// boundary names it.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** The app folder (the parent of app/scripts). */
export const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const SOURCE_FILE = /\.tsx?$/;
const DECLARATION_FILE = /\.d\.ts$/;
/** A React hook's name (`useParts`): only a hook called with arguments is seen through (a factory such as createX is not). */
const HOOK_NAME = /^use[A-Z0-9]/;
/** Calls whose first argument is the function itself (`useCallback(fn, deps)`, `memo(Component)`). */
const FUNCTION_WRAPPERS = new Set(['useCallback', 'memo', 'forwardRef']);
/** The app's own code, relative to the app folder: what definedMemberNames scans by default. */
const APP_CODE = ['src', 'App.tsx', 'index.ts'];
/**
 * Globals that are ECMAScript built-ins (or the timers every JavaScript host
 * has): a call of one, or through one, runs no app code except a function
 * handed to it, which is followed where it is handed on. console and fetch
 * are not here: some checks forbid them.
 */
export const BUILT_IN_GLOBALS = new Set(['JSON', 'Math', 'Number', 'String', 'Boolean', 'Object', 'Array', 'Promise', 'Error',
  'TypeError', 'RangeError', 'SyntaxError', 'BigInt', 'Date', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Symbol', 'RegExp', 'Uint8Array',
  'Uint16Array', 'Uint32Array', 'Int32Array', 'ArrayBuffer', 'DataView', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI',
  'decodeURI', 'queueMicrotask', 'structuredClone', 'TextEncoder', 'TextDecoder', 'AbortController', 'URL', 'URLSearchParams',
  'Intl', 'Reflect']);
/** The names of the global object: a call through one can reach whatever any code put there. */
export const GLOBAL_OBJECTS = new Set(['globalThis', 'global', 'window', 'self']);
/** The extensions tried, in this order, for a relative import written without one. */
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

/** The string tables: for each language, the file and the name of the const it exports (src/i18n/index.ts reads the same two). */
export const CATALOG_TABLES = Object.freeze({ en: { rel: 'src/i18n/en.ts', name: 'en' }, es: { rel: 'src/i18n/es.ts', name: 'es' } });
/** A `{name}` placeholder, exactly as src/i18n/index.ts's placeholdersOf and fill() recognise one. */
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g;
/** The style properties whose literal values the token slices replace (see styleLiterals). */
export const STYLE_LITERAL_PROPERTIES = /^(fontSize|lineHeight|fontWeight|(padding|margin)(Top|Bottom|Left|Right|Horizontal|Vertical|Start|End)?|gap|rowGap|columnGap|border(TopLeft|TopRight|BottomLeft|BottomRight|TopStart|TopEnd|BottomStart|BottomEnd)?Radius)$/;
/** A JSX attribute or object property that holds styles: `style`, or a name ending in `Style` (`contentContainerStyle`). */
const STYLE_PROP = /^(style|[A-Za-z_$][A-Za-z0-9_$]*Style)$/;
/** A property or JSX attribute whose value is a colour: `color`, or a name ending in `Color` (with React Native's `…ColorAndroid`). */
export const COLOUR_PROPERTY = /^(color|[A-Za-z_$][A-Za-z0-9_$]*Color(Android|IOS)?)$/;
/** A string written as a colour: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(…), rgba(…), hsl(…), hsla(…). */
export const COLOUR_TEXT = /^(#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(rgba?|hsla?)\([^)]*\))$/;

/** Fills `{name}` placeholders as src/i18n/index.ts's fill() does: a name with no own property in params is left as written. */
export function fillTemplate(template, params) {
  if (!params) return template;
  return template.replace(PLACEHOLDER, (whole, name) => (Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole));
}

/** A RegExp matching a whole sentence made from `template`, each placeholder any non-empty text (a repeated name the same text), and the names in group order. */
function templateMatcher(template) {
  const names = [];
  let source = '';
  let last = 0;
  for (const m of template.matchAll(PLACEHOLDER)) {
    source += template.slice(last, m.index).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const i = names.indexOf(m[1]);
    if (i >= 0) source += `\\${i + 1}`;
    else {
      names.push(m[1]);
      source += '([\\s\\S]+?)';
    }
    last = m.index + m[0].length;
  }
  source += template.slice(last).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { re: new RegExp(`^${source}$`), names };
}

/** A style value as a summary key: a number as String() writes it, a string in double quotes. */
function shownValue(v) {
  return typeof v === 'number' ? String(v) : JSON.stringify(v);
}

const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });

function scriptKindOf(rel) {
  if (rel.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (rel.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.(m?js|cjs)$/.test(rel)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function normalizeRel(rel) {
  const n = posix.normalize(String(rel).replace(/\\/g, '/'));
  return n.startsWith('./') ? n.slice(2) : n;
}

/** Strips parentheses, `as`, `satisfies` and `!` around an expression. */
function skipOuter(expr) {
  let e = expr;
  while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) ||
    (ts.isSatisfiesExpression && ts.isSatisfiesExpression(e)) || ts.isTypeAssertionExpression(e))) {
    e = e.expression;
  }
  return e;
}

function isFunctionLike(node) {
  return Boolean(node) && (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node));
}

/**
 * The dotted name of a callee or value: `signWith`, `importedKeyVault.read`,
 * `this.save`, `a.b.c`; `x['y']` counts as `x.y`. Null when any part is not a
 * plain name (a call result, an index by a variable).
 */
function dottedName(expr) {
  const e = skipOuter(expr);
  if (!e) return null;
  if (ts.isIdentifier(e)) return e.text;
  if (e.kind === ts.SyntaxKind.ThisKeyword) return 'this';
  if (ts.isPropertyAccessExpression(e)) {
    const base = dottedName(e.expression);
    return base === null ? null : `${base}.${e.name.text}`;
  }
  if (ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression)) {
    const base = dottedName(e.expression);
    return base === null ? null : `${base}.${e.argumentExpression.text}`;
  }
  return null;
}

/**
 * The name a chain of member reads and calls starts from (`globalThis` in
 * `(globalThis as any).get?.().ask`), or null when it starts from anything
 * else (a literal, a `new`, a parenthesized operator).
 */
function chainRoot(expr) {
  let e = skipOuter(expr);
  while (e && (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) || ts.isCallExpression(e))) e = skipOuter(e.expression);
  if (e && ts.isIdentifier(e)) return e.text;
  if (e && e.kind === ts.SyntaxKind.ThisKeyword) return 'this';
  return null;
}

/** The function a variable's initializer holds, unwrapping `useCallback(fn, …)`, `memo(fn)` and `forwardRef(fn)`. */
function functionValue(init) {
  const e = skipOuter(init);
  if (!e) return null;
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return e;
  if (ts.isCallExpression(e)) {
    const callee = dottedName(e.expression);
    const last = callee === null ? null : callee.split('.').pop();
    if (last !== null && FUNCTION_WRAPPERS.has(last) && e.arguments.length > 0) return functionValue(e.arguments[0]);
  }
  return null;
}

function walk(node, visit) {
  if (visit(node) === false) return;
  ts.forEachChild(node, (child) => walk(child, visit));
}

/** The nearest function-like node (or the source file) that contains `node`, not counting `node` itself. */
function scopeOf(node) {
  let p = node.parent;
  while (p && !isFunctionLike(p) && !ts.isSourceFile(p)) p = p.parent;
  return p ?? null;
}

function isAncestor(maybeAncestor, node) {
  for (let p = node; p; p = p.parent) if (p === maybeAncestor) return true;
  return false;
}

/** Whether an expression is plainly not a function: a string, number, boolean, null, template, regular expression, array or object literal. */
function isPlainValue(init) {
  const e = skipOuter(init);
  if (!e) return false;
  return ts.isStringLiteralLike(e) || ts.isNumericLiteral(e) || ts.isBigIntLiteral(e) || ts.isTemplateExpression(e) ||
    ts.isRegularExpressionLiteral(e) || ts.isArrayLiteralExpression(e) || ts.isObjectLiteralExpression(e) ||
    e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword || e.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isPrefixUnaryExpression(e) && ts.isNumericLiteral(e.operand));
}

/** The member names one syntax tree may give a function value (see definedMemberNames); cached per tree. */
const memberNamesCache = new WeakMap();
function memberNamesOf(sf) {
  if (memberNamesCache.has(sf)) return memberNamesCache.get(sf);
  const out = new Set();
  const notPlain = (init) => !isPlainValue(init);
  walk(sf, (n) => {
    if (ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return false;
    let name = null;
    if (ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n) || ts.isShorthandPropertyAssignment(n)) name = memberKeyText(n.name);
    else if ((ts.isPropertyAssignment(n) || ts.isPropertyDeclaration(n)) && (!n.initializer || notPlain(n.initializer))) name = memberKeyText(n.name);
    else if (ts.isJsxAttribute(n) && n.initializer && !ts.isStringLiteral(n.initializer)) name = n.name.getText(sf);
    else if (ts.isBinaryExpression(n) && ASSIGNMENTS.has(n.operatorToken.kind) && notPlain(n.right)) {
      // `x.m = fn`, `x['m'] = fn`, and the logical assignments (`x.m ??= fn`).
      const left = skipOuter(n.left);
      if (left && ts.isPropertyAccessExpression(left)) name = left.name.text;
      else if (left && ts.isElementAccessExpression(left) && ts.isStringLiteralLike(left.argumentExpression)) name = left.argumentExpression.text;
    } else if (ts.isBindingElement(n) && n.initializer && notPlain(n.initializer) && n.parent && ts.isObjectBindingPattern(n.parent)) {
      // A destructuring default: `const { m = fn } = obj` (or a parameter `{ m = fn }`) gives obj's member m a function.
      name = n.propertyName ? memberKeyText(n.propertyName) : ts.isIdentifier(n.name) ? n.name.text : null;
    }
    if (name !== null) out.add(name);
    return true;
  });
  memberNamesCache.set(sf, out);
  return out;
}

/** The assignment operators by which a property can be given a value. */
const ASSIGNMENTS = new Set([ts.SyntaxKind.EqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken]);

/** A member key as written, also a computed key that is a string (`['m']`); null for any other computed key. */
function memberKeyText(name) {
  if (name && ts.isComputedPropertyName(name)) {
    const e = skipOuter(name.expression);
    return e && ts.isStringLiteralLike(e) ? e.text : null;
  }
  return propertyNameText(name);
}

function propertyNameText(name) {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name) || ts.isPrivateIdentifier(name)) return name.text;
  return null;
}

/**
 * Makes a query over a tree of sources.
 *
 * @param {object} [options]
 * @param {string} [options.root]    folder the relative paths are read from (default: the app folder)
 * @param {Record<string,string>} [options.files]    source texts held in memory; when given, nothing is read from disk
 * @param {Record<string,string>} [options.overlay]  texts that replace (or add) files of the root
 * @param {object} [options.base]    a query over the same root and files whose syntax trees are reused for every
 *                                   file the overlay does not replace (so a mutant tree is not parsed again whole)
 */
export function createSourceQuery({ root = APP_ROOT, files = null, overlay = null, base = null } = {}) {
  const memory = files ? new Map(Object.entries(files).map(([k, v]) => [normalizeRel(k), v])) : null;
  const over = overlay ? new Map(Object.entries(overlay).map(([k, v]) => [normalizeRel(k), v])) : new Map();
  const texts = new Map();
  const trees = new Map();
  const defsCache = new Map();
  const importsCache = new Map();

  function exists(rel) {
    const r = normalizeRel(rel);
    if (over.has(r)) return true;
    if (memory) return memory.has(r);
    const abs = join(root, r);
    return existsSync(abs) && statSync(abs).isFile();
  }

  function textOf(rel) {
    const r = normalizeRel(rel);
    if (texts.has(r)) return texts.get(r);
    let text;
    if (over.has(r)) text = over.get(r);
    else if (memory) text = memory.get(r);
    else if (exists(r)) text = readFileSync(join(root, r), 'utf8');
    if (typeof text !== 'string') throw new Error(`source-query: no such file: ${r}`);
    texts.set(r, text);
    return text;
  }

  /** The syntax tree of one file (cached; parents set). Throws when the file does not exist. */
  function parse(rel) {
    const r = normalizeRel(rel);
    if (base && !over.has(r)) return base.parse(r);
    if (!trees.has(r)) trees.set(r, ts.createSourceFile(r, textOf(r), ts.ScriptTarget.Latest, true, scriptKindOf(r)));
    return trees.get(r);
  }

  function lineOf(node) {
    const sf = node.getSourceFile();
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  }

  /** Normalized source text of an expression: comments, line breaks and spacing are the printer's, not the author's. */
  function normalized(node) {
    return printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()).replace(/\s+/g, ' ').trim();
  }

  // -------------------------------------------------------------------------
  // The functions and objects a file defines, and what it imports
  // -------------------------------------------------------------------------

  function makeDef(rel, name, fnNode, declNode, enclosing) {
    return { rel, name, node: fnNode, decl: declNode, scope: scopeOf(declNode), enclosing, line: lineOf(declNode) };
  }

  /** { functions: Map name -> [def], objects: Map name -> [{ decl, scope, members: Map prop -> def | { alias } }] }. */
  function defsOf(rel) {
    const r = normalizeRel(rel);
    if (defsCache.has(r)) return defsCache.get(r);
    const sf = parse(r);
    const functions = new Map();
    const objects = new Map();
    const add = (map, name, value) => {
      if (!map.has(name)) map.set(name, []);
      map.get(name).push(value);
    };
    const stack = [];
    const visit = (node) => {
      let pushed = false;
      if (ts.isFunctionDeclaration(node) && node.name) {
        add(functions, node.name.text, makeDef(r, node.name.text, node, node, [...stack]));
        stack.push(node.name.text);
        pushed = true;
      } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const fn = functionValue(node.initializer);
        if (fn) {
          add(functions, node.name.text, makeDef(r, node.name.text, fn, node, [...stack]));
          stack.push(node.name.text);
          pushed = true;
        } else {
          const init = skipOuter(node.initializer);
          if (init && ts.isObjectLiteralExpression(init)) {
            const members = new Map();
            for (const prop of init.properties) {
              const key = propertyNameText(prop.name);
              if (key === null) continue;
              if (ts.isMethodDeclaration(prop)) members.set(key, makeDef(r, `${node.name.text}.${key}`, prop, prop, [...stack, node.name.text]));
              else if (ts.isPropertyAssignment(prop)) {
                const fn2 = functionValue(prop.initializer);
                if (fn2) members.set(key, makeDef(r, `${node.name.text}.${key}`, fn2, prop, [...stack, node.name.text]));
                else {
                  const aliased = skipOuter(prop.initializer);
                  if (aliased && ts.isIdentifier(aliased)) members.set(key, { alias: aliased.text, at: prop });
                }
              } else if (ts.isShorthandPropertyAssignment(prop)) members.set(key, { alias: prop.name.text, at: prop });
            }
            add(objects, node.name.text, { decl: node, scope: scopeOf(node), members });
          }
        }
      }
      ts.forEachChild(node, visit);
      if (pushed) stack.pop();
    };
    visit(sf);
    const out = { functions, objects };
    defsCache.set(r, out);
    return out;
  }

  /** The import declarations of a file: [{ module, imported, local, typeOnly, line }]; `imported` is 'default' or '*' for those forms. */
  function imports(rel) {
    const r = normalizeRel(rel);
    if (importsCache.has(r)) return importsCache.get(r);
    const sf = parse(r);
    const out = [];
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !st.importClause || !ts.isStringLiteralLike(st.moduleSpecifier)) continue;
      const module = st.moduleSpecifier.text;
      const clause = st.importClause;
      const allType = Boolean(clause.isTypeOnly);
      const line = lineOf(st);
      if (clause.name) out.push({ module, imported: 'default', local: clause.name.text, typeOnly: allType, line });
      const nb = clause.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) out.push({ module, imported: '*', local: nb.name.text, typeOnly: allType, line });
      if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          out.push({ module, imported: (el.propertyName ?? el.name).text, local: el.name.text, typeOnly: allType || Boolean(el.isTypeOnly), line });
        }
      }
    }
    importsCache.set(r, out);
    return out;
  }

  /** The file a relative import names, or null for a package import or a file that does not exist. */
  function resolveModule(fromRel, spec) {
    if (!spec.startsWith('.')) return null;
    const base = posix.normalize(posix.join(posix.dirname(normalizeRel(fromRel)), spec));
    for (const suffix of RESOLVE_SUFFIXES) {
      const candidate = base + suffix;
      if (SOURCE_FILE.test(candidate) && exists(candidate)) return candidate;
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Finding a function
  // -------------------------------------------------------------------------

  /**
   * One function of a file by name. `within` names an enclosing function
   * (a component, for a handler declared inside it) when the name is used
   * more than once in the file. Throws when nothing matches, and when more
   * than one definition matches, so a check never passes because it looked
   * at nothing or at the wrong copy.
   */
  function findFunction(rel, name, { within = null } = {}) {
    const r = normalizeRel(rel);
    let found = defsOf(r).functions.get(name) ?? [];
    if (within !== null) found = found.filter((d) => d.enclosing.includes(within));
    if (found.length === 0) {
      throw new Error(`source-query: function ${name}${within !== null ? ` inside ${within}` : ''} not found in ${r}`);
    }
    if (found.length > 1) {
      throw new Error(`source-query: function ${name} is defined ${found.length} times in ${r} (lines ${found.map((d) => d.line).join(', ')}); name the enclosing function with { within }`);
    }
    return found[0];
  }

  /** Whether a top-level statement of `rel` is marked `export` and declares `name` (a function, variable, class or enum; not `export default`). */
  function exportsLocally(rel, name) {
    for (const st of parse(rel).statements) {
      const mods = st.modifiers ?? [];
      if (!mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) || mods.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) continue;
      if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && st.name && st.name.text === name) return true;
      if (ts.isVariableStatement(st) && st.declarationList.declarations.some((d) => boundNames(d.name).includes(name))) return true;
    }
    return false;
  }

  /**
   * Every binding that module `rel` exports under `wanted`, as
   * [{ binding, via }] (`binding` as resolveName gives it; `via` the files
   * passed through, `rel` first). Unlike resolveExport, which reach() uses and
   * which takes the first answer, this keeps every candidate a star export
   * gives, so that findExported can refuse an ambiguous name, and it counts a
   * local name only when the file really exports it.
   */
  function exportCandidates(rel, wanted, via, seen) {
    const key = `${rel}|${wanted}`;
    if (seen.has(key)) return [];
    seen.add(key);
    const sf = parse(rel);
    const stars = [];
    // A name the file imports and then exports (`import { a } from './x'; export { a as b }`).
    const viaImport = (local) => {
      const imp = imports(rel).find((i) => i.local === local && !i.typeOnly);
      return imp ? exportImport(rel, imp.module, imp.imported, via, seen) : null;
    };
    for (const st of sf.statements) {
      if (ts.isExportDeclaration(st)) {
        if (st.isTypeOnly) continue;
        const from = st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
        const clause = st.exportClause;
        if (!clause) {
          if (from !== null) stars.push(from);
        } else if (ts.isNamespaceExport(clause)) {
          if (clause.name.text === wanted && from !== null) return exportImport(rel, from, '*', via, seen);
        } else {
          for (const el of clause.elements) {
            if (el.isTypeOnly || el.name.text !== wanted) continue;
            const local = (el.propertyName ?? el.name).text;
            if (from !== null) return exportImport(rel, from, local, via, seen);
            return viaImport(local) ?? [{ binding: resolveName(rel, local, null), via }];
          }
        }
      } else if (wanted === 'default') {
        if (ts.isFunctionDeclaration(st) && st.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) {
          const named = st.name ? defsOf(rel).functions.get(st.name.text)?.find((x) => x.node === st) : null;
          return [{ binding: { kind: 'functions', defs: [named ?? makeDef(rel, 'default', st, st, [])] }, via }];
        }
        if (ts.isExportAssignment(st) && !st.isExportEquals) {
          const e = skipOuter(st.expression);
          if (e && ts.isIdentifier(e)) return viaImport(e.text) ?? [{ binding: resolveName(rel, e.text, null), via }];
          const fn = functionValue(e);
          return [{ binding: fn ? { kind: 'functions', defs: [makeDef(rel, 'default', fn, st, [])] } : { kind: 'unknown' }, via }];
        }
      }
    }
    if (wanted === 'default') return [];
    if (exportsLocally(rel, wanted)) return [{ binding: resolveName(rel, wanted, null), via }];
    // `export * from` never re-exports `default`, and a local export hides a starred one of the same name.
    return stars.flatMap((from) => exportImport(rel, from, wanted, via, seen));
  }

  /** The candidates for `imported` of the module `spec` names from `fromRel` (see exportCandidates). */
  function exportImport(fromRel, spec, imported, via, seen) {
    if (!spec.startsWith('.')) return [{ binding: { kind: 'package', module: spec, imported }, via }];
    const target = resolveModule(fromRel, spec);
    if (target === null) return [{ binding: { kind: 'unresolved', module: posix.join(posix.dirname(fromRel), spec) }, via }];
    if (imported === '*') return [{ binding: { kind: 'namespace', rel: target }, via: [...via, target] }];
    return exportCandidates(target, imported, [...via, target], seen);
  }

  /**
   * The function that the module `rel` exports under `name`, wherever it is
   * defined: in `rel` itself (`export function name`, `export const name =
   * …`), or behind a re-export, followed through any number of files:
   * `export { name } from './x'`, `export { other as name } from './x'`,
   * `export * from './x'`, and a name imported and then exported (`import {
   * a } from './x'; export { a as name }`); `name` 'default' asks for the
   * default export. Returns the definition as findFunction does, plus
   * `exportedAs` (the name asked for) and `via` (the files passed through,
   * `rel` first and the defining file last).
   *
   * So a check can keep naming a function by the file that has always
   * exported it after the function moves into another file behind a
   * re-export. Throws, as findFunction does, when nothing is exported under
   * the name (a function the file defines but does not export, or only
   * imports, counts as not exported), when the name is ambiguous (two star
   * exports give two different bindings; a star export of a package counts
   * as one, since the package's names are not known here), when it is
   * re-exported from a package or names no file, when it is not a function
   * (an object, a class, a namespace), and when it is defined more than once
   * in its file.
   */
  function findExported(rel, name) {
    const r = normalizeRel(rel);
    parse(r);
    const found = exportCandidates(r, name, [r], new Set());
    // Two paths to the same function (a diamond of star exports) are one binding.
    const distinct = [];
    for (const c of found) {
      const node = c.binding.kind === 'functions' && c.binding.defs.length === 1 ? c.binding.defs[0].node : null;
      if (node !== null && distinct.some((d) => d.binding.kind === 'functions' && d.binding.defs.length === 1 && d.binding.defs[0].node === node)) continue;
      distinct.push(c);
    }
    const describe = (c) => {
      const b = c.binding;
      if (b.kind === 'package') return `the package ${b.module}`;
      if (b.kind === 'functions') return b.defs.map((d) => `${d.rel}:${d.line}`).join(', ');
      return `${b.kind}${b.rel ? ` ${b.rel}` : b.module ? ` ${b.module}` : ''}`;
    };
    if (distinct.length === 0) throw new Error(`source-query: ${r} exports no function ${name}`);
    if (distinct.length > 1) {
      throw new Error(`source-query: the export ${name} of ${r} is ambiguous: star exports give ${distinct.map(describe).join(' and ')}`);
    }
    const { binding, via } = distinct[0];
    if (binding.kind === 'package') throw new Error(`source-query: the export ${name} of ${r} comes from the package ${binding.module}, which is not followed`);
    if (binding.kind === 'unresolved') throw new Error(`source-query: the export ${name} of ${r} comes from ${binding.module}, which names no file`);
    if (binding.kind !== 'functions') throw new Error(`source-query: the export ${name} of ${r} is not a function this helper can find (${describe(distinct[0])})`);
    if (binding.defs.length > 1) {
      throw new Error(`source-query: the export ${name} of ${r} is defined ${binding.defs.length} times in ${binding.defs[0].rel} (lines ${binding.defs.map((d) => d.line).join(', ')})`);
    }
    return { ...binding.defs[0], exportedAs: name, via };
  }

  function nodeOf(target) {
    if (target && target.node && typeof target.node.kind === 'number') return target.node;
    if (target && typeof target.kind === 'number') return target;
    throw new Error('source-query: expected a function found by findFunction, or a syntax node');
  }

  // -------------------------------------------------------------------------
  // Calls and references
  // -------------------------------------------------------------------------

  /**
   * Every call inside `target` (a found function or any node), in the order
   * the calls appear in the text (an outer call before the calls in its
   * arguments). Calls inside nested functions are included. Each entry:
   * { name, callee, kind: 'call' | 'new', line, node }; `name` is the dotted
   * name (null when the callee is not a chain of plain names), `callee` its
   * last part.
   */
  function calls(target) {
    const root = nodeOf(target);
    const out = [];
    walk(root, (n) => {
      if (ts.isTypeNode(n)) return false;
      if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
        const callee = skipOuter(n.expression);
        const name = dottedName(callee);
        let last = null;
        if (name !== null) last = name.split('.').pop();
        else if (callee && ts.isPropertyAccessExpression(callee)) last = callee.name.text;
        if (last !== null) out.push({ name, callee: last, kind: ts.isNewExpression(n) ? 'new' : 'call', line: lineOf(n), node: n });
      }
      return true;
    });
    return out;
  }

  /** The names of calls(target), in order; a call whose callee is not a plain chain is listed by its last part. */
  function callsInOrder(target) {
    return calls(target).map((c) => c.name ?? c.callee);
  }

  /**
   * Identifiers inside `target` used as values (passed on, stored, rendered as
   * a JSX tag), not as a callee, a declared name, a property name or a type.
   */
  function references(target) {
    const root = nodeOf(target);
    const out = [];
    walk(root, (n) => {
      if (ts.isTypeNode(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) return false;
      if (!ts.isIdentifier(n) || n === root) return true;
      const p = n.parent;
      if (!p) return true;
      if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && skipOuter(p.expression) === n) return true;
      if (p.name === n && !ts.isShorthandPropertyAssignment(p)) return true;
      if (p.propertyName === n || p.label === n) return true;
      if (ts.isJsxClosingElement(p)) return true;
      if (ts.isPropertyAccessExpression(p) && p.expression === n) {
        // The base of a chain: `importedKeyVault` in `importedKeyVault.read()` is recorded through the call itself.
        let top = p;
        while (ts.isPropertyAccessExpression(top.parent) && top.parent.expression === top) top = top.parent;
        const outer = top.parent;
        if (outer && (ts.isCallExpression(outer) || ts.isNewExpression(outer)) && skipOuter(outer.expression) === top) return true;
      }
      out.push({ name: n.text, line: lineOf(n), node: n });
      return true;
    });
    return out;
  }

  // -------------------------------------------------------------------------
  // Name resolution
  // -------------------------------------------------------------------------

  /** Definitions of `name` in `rel` that are visible from `site` (lexical scope), or every top-level one when `site` is null. */
  function visible(list, site) {
    if (site === null) return list.filter((d) => d.scope !== null && ts.isSourceFile(d.scope));
    return list.filter((d) => d.scope !== null && isAncestor(d.scope, site));
  }

  /**
   * What `name` means in `rel`, seen from `site`: { kind: 'functions', defs } |
   * { kind: 'object', rel, entry } | { kind: 'namespace', rel } |
   * { kind: 'package', module, imported } | { kind: 'unresolved', module } | { kind: 'unknown' }.
   */
  function resolveName(rel, name, site, seen = new Set()) {
    const r = normalizeRel(rel);
    const d = defsOf(r);
    const fns = visible(d.functions.get(name) ?? [], site);
    if (fns.length > 0) return { kind: 'functions', defs: fns };
    const objs = visible(d.objects.get(name) ?? [], site);
    if (objs.length > 0) return { kind: 'object', rel: r, entry: objs[objs.length - 1] };
    const imp = imports(r).find((i) => i.local === name && !i.typeOnly);
    if (imp) return resolveImport(r, imp.module, imp.imported, seen);
    return { kind: 'unknown' };
  }

  function resolveImport(fromRel, spec, imported, seen = new Set()) {
    if (!spec.startsWith('.')) return { kind: 'package', module: spec, imported };
    const target = resolveModule(fromRel, spec);
    if (target === null) return { kind: 'unresolved', module: posix.join(posix.dirname(fromRel), spec) };
    if (imported === '*') return { kind: 'namespace', rel: target };
    return resolveExport(target, imported, seen);
  }

  /** What module `rel` exports under `exportName`, following re-exports. */
  function resolveExport(rel, exportName, seen = new Set()) {
    const key = `${rel}|${exportName}`;
    if (seen.has(key)) return { kind: 'unknown' };
    seen.add(key);
    const sf = parse(rel);
    const starModules = [];
    for (const st of sf.statements) {
      if (ts.isExportDeclaration(st)) {
        if (st.isTypeOnly) continue;
        const from = st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
        const clause = st.exportClause;
        if (!clause) {
          if (from !== null) starModules.push(from);
        } else if (ts.isNamespaceExport(clause)) {
          if (clause.name.text === exportName && from !== null) return resolveImport(rel, from, '*', seen);
        } else {
          for (const el of clause.elements) {
            if (el.isTypeOnly || el.name.text !== exportName) continue;
            const local = (el.propertyName ?? el.name).text;
            return from !== null ? resolveImport(rel, from, local, seen) : resolveName(rel, local, null, seen);
          }
        }
      } else if (exportName === 'default') {
        if (ts.isFunctionDeclaration(st) && st.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) {
          const named = st.name ? defsOf(rel).functions.get(st.name.text)?.find((x) => x.node === st) : null;
          return { kind: 'functions', defs: [named ?? makeDef(rel, 'default', st, st, [])] };
        }
        if (ts.isExportAssignment(st) && !st.isExportEquals) {
          const e = skipOuter(st.expression);
          if (ts.isIdentifier(e)) return resolveName(rel, e.text, null, seen);
          const fn = functionValue(e);
          if (fn) return { kind: 'functions', defs: [makeDef(rel, 'default', fn, st, [])] };
        }
      }
    }
    if (exportName !== 'default') {
      const local = resolveName(rel, exportName, null, seen);
      if (local.kind !== 'unknown') return local;
      for (const from of starModules) {
        const viaStar = resolveImport(rel, from, exportName, seen);
        if (viaStar.kind !== 'unknown') return viaStar;
      }
    }
    return { kind: 'unknown' };
  }

  /**
   * The method `prop` of the class that `this` stands for at `site`, as a
   * function definition, or null. `this` is that class's instance when the
   * nearest enclosing function that is not an arrow function is a method,
   * constructor, accessor or property initializer of the class (an arrow
   * function keeps the `this` around it); any other function has a `this` of
   * its own, and the answer is null. The method is one the class body itself
   * declares (a method, or a property holding a function); an inherited one is
   * not found.
   */
  function methodOfThis(rel, site, prop) {
    let p = site.parent;
    while (p && !ts.isClassLike(p) && (!isFunctionLike(p) || ts.isArrowFunction(p)) && !ts.isConstructorDeclaration(p) &&
      !ts.isGetAccessorDeclaration(p) && !ts.isSetAccessorDeclaration(p) && !ts.isPropertyDeclaration(p)) p = p.parent;
    if (!p) return null;
    let cls = null;
    if (ts.isClassLike(p)) cls = p;
    else if ((ts.isMethodDeclaration(p) || ts.isConstructorDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p) ||
      ts.isPropertyDeclaration(p)) && p.parent && ts.isClassLike(p.parent)) cls = p.parent;
    if (cls === null) return null;
    const className = cls.name ? cls.name.text : '(class)';
    for (const member of cls.members) {
      if (propertyNameText(member.name) !== prop) continue;
      if (ts.isMethodDeclaration(member) && member.body) return makeDef(rel, `${className}.${prop}`, member, member, [className]);
      if (ts.isPropertyDeclaration(member) && member.initializer) {
        const fn = functionValue(member.initializer);
        if (fn) return makeDef(rel, `${className}.${prop}`, fn, member, [className]);
      }
    }
    return null;
  }

  /** The names a binding pattern or a plain name declares (`a`, `{ a, b: c }`, `[d, ...e]`). */
  function boundNames(name) {
    if (!name) return [];
    if (ts.isIdentifier(name)) return [name.text];
    if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
      return name.elements.flatMap((el) => (ts.isBindingElement(el) ? boundNames(el.name) : []));
    }
    return [];
  }

  /**
   * Where `name` sits in the top level of a binding pattern: { position } in
   * an array pattern (`[value, setValue]`: setValue is 1), { property } in an
   * object pattern (`{ importPrivateKey: f }`: f is importPrivateKey), or {}.
   */
  function patternSlot(pattern, name) {
    if (ts.isArrayBindingPattern(pattern)) {
      const i = pattern.elements.findIndex((el) => ts.isBindingElement(el) && ts.isIdentifier(el.name) && el.name.text === name);
      return i >= 0 ? { position: i } : {};
    }
    if (ts.isObjectBindingPattern(pattern)) {
      const el = pattern.elements.find((e) => ts.isIdentifier(e.name) && e.name.text === name);
      if (el) return { property: propertyNameText(el.propertyName ?? el.name) };
    }
    return {};
  }

  /** The dotted name of the call a variable is initialized from (`useState` in `const [a, setA] = useState()`), through `await`. */
  function initializerCallee(decl) {
    let e = skipOuter(decl.initializer);
    if (e && ts.isAwaitExpression(e)) e = skipOuter(e.expression);
    return e && ts.isCallExpression(e) ? dottedName(e.expression) : null;
  }

  /**
   * Where a name that resolveName could not resolve is declared, seen from
   * `site`: { kind: 'parameter', property? } (of an enclosing function),
   * { kind: 'variable', from, fromModule, position?, property? } (a local or
   * module variable that holds no function or object literal; `from` is the
   * dotted name of the call that initialized it, `fromModule` the package
   * that call was imported from, `init` the plain name it was set to when it
   * was set to one (`const out = console`), and `position` or `property` where the name
   * sits in a destructuring pattern), { kind: 'imported value', module } (an
   * import of something that is not a function or an object literal, such as
   * a class or a value made by a call), { kind: 'this' }, or { kind: 'global' }
   * (declared nowhere in the file).
   */
  function bindingOf(rel, name, site) {
    if (name === 'this') return { kind: 'this' };
    const found = declarationOf(rel, name, site);
    if (found.kind === 'parameter') {
      // A hook's parameter that its one call is given as a plain name: described as that name where the call stands.
      const fwd = forwardedArgumentName(rel, name, site);
      if (fwd !== null) return bindingOf(fwd.rel, fwd.name, fwd.site);
      return { kind: 'parameter', ...patternSlot(found.param.name, name) };
    }
    if (found.kind === 'variable' && found.decl) {
      // A name taken from a composed hook's object (a call with arguments), when the object's member is a plain name:
      // described as that name where the object is made.
      const made = madeMemberName(rel, name, site);
      if (made !== null) return bindingOf(made.rel, made.name, made.site);
      const decl = found.decl;
      const from = initializerCallee(decl);
      const root = from === null ? null : from.split('.')[0];
      const imp = root === null ? null : imports(rel).find((i) => i.local === root && !i.typeOnly);
      const plain = from === null ? dottedName(skipOuter(decl.initializer) ?? null) : null;
      return { kind: 'variable', from, fromModule: imp && !imp.module.startsWith('.') ? imp.module : null, ...(plain ? { init: plain } : {}),
        ...patternSlot(decl.name, name) };
    }
    if (found.kind === 'variable') return { kind: 'variable', from: null, fromModule: null };
    if (found.kind === 'imported') return { kind: 'imported value', module: found.imp.module };
    return { kind: 'global' };
  }

  /**
   * Where `name` is declared, seen from `site`, walking outwards through the
   * enclosing scopes: { kind: 'parameter', param } (of an enclosing function),
   * { kind: 'variable', decl, list } (a variable statement; `list` is its
   * declaration list, so a caller can ask whether it is `const`),
   * { kind: 'variable' } (a catch clause, a loop variable, a class or an enum),
   * { kind: 'imported', imp }, or { kind: 'global' } (declared nowhere in the file).
   */
  function declarationOf(rel, name, site) {
    for (let p = site ? site.parent : null; p; p = p.parent) {
      if (isFunctionLike(p) || ts.isConstructorDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) {
        const param = p.parameters.find((x) => boundNames(x.name).includes(name));
        if (param) return { kind: 'parameter', param };
      }
      if (ts.isCatchClause(p) && p.variableDeclaration && boundNames(p.variableDeclaration.name).includes(name)) return { kind: 'variable' };
      if ((ts.isForOfStatement(p) || ts.isForInStatement(p) || ts.isForStatement(p)) && p.initializer && ts.isVariableDeclarationList(p.initializer)) {
        if (p.initializer.declarations.some((d) => boundNames(d.name).includes(name))) return { kind: 'variable' };
      }
      if (p.statements) {
        for (const st of p.statements) {
          if (ts.isVariableStatement(st)) {
            const decl = st.declarationList.declarations.find((d) => boundNames(d.name).includes(name));
            if (decl) return { kind: 'variable', decl, list: st.declarationList };
          } else if ((ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && st.name && st.name.text === name) {
            return { kind: 'variable' };
          }
        }
      }
    }
    const imp = imports(rel).find((i) => i.local === name && !i.typeOnly);
    if (imp) return { kind: 'imported', imp };
    return { kind: 'global' };
  }

  // -------------------------------------------------------------------------
  // Values taken from a React context
  // -------------------------------------------------------------------------

  /** Whether the dotted name `callee` of `rel` is React's export `exported` (`useContext`, or `React.useContext` with React imported from 'react'). */
  function isReactExport(rel, callee, exported) {
    if (callee === null) return false;
    const parts = callee.split('.');
    if (parts.length === 1) return imports(rel).some((i) => i.local === parts[0] && i.module === 'react' && i.imported === exported && !i.typeOnly);
    if (parts.length === 2 && parts[1] === exported) {
      return imports(rel).some((i) => i.local === parts[0] && i.module === 'react' && (i.imported === 'default' || i.imported === '*') && !i.typeOnly);
    }
    return false;
  }

  /** The return statements of a function itself, not of the functions nested in it; an expression body counts as one. */
  function ownReturns(fn) {
    if (!fn.body) return [];
    if (!ts.isBlock(fn.body)) return [fn.body];
    const out = [];
    const visit = (n) => {
      if (n !== fn && (isFunctionLike(n) || ts.isClassLike(n))) return;
      if (ts.isReturnStatement(n)) out.push(n.expression ?? null);
      ts.forEachChild(n, visit);
    };
    ts.forEachChild(fn.body, visit);
    return out;
  }

  /** The single function a dotted callee names (`useWallet`, or `ns.useWallet` through a namespace import), or null. */
  function functionOfCallee(rel, callee, site) {
    if (callee === null) return null;
    const parts = callee.split('.');
    let b = { kind: 'unknown' };
    if (parts.length === 1) b = resolveName(rel, parts[0], site);
    else if (parts.length === 2) b = memberOf(resolveName(rel, parts[0], site), parts[1]);
    return b.kind === 'functions' && b.defs.length === 1 ? b.defs[0] : null;
  }

  const contextCache = new Map();
  /**
   * The value that the hook `hookDef` hands out, when the hook is a context
   * hook whose provider can be found without a type checker:
   *
   *  - every return statement of the hook returns `useContext(C)` (React's),
   *    or a `const` of the hook set to `useContext(C)`;
   *  - C is a top-level `const C = createContext(…)` (React's) of the hook's
   *    file and is not exported, so no other file can provide it; and in that
   *    file C is used only there, in `useContext(C)` and as the tag
   *    `C.Provider`, so no alias can provide it either;
   *  - there is exactly one `<C.Provider …>`, with a `value={…}` attribute and
   *    no spread; the value is an object literal, or a `const` set to one or
   *    to `useMemo(() => objectLiteral, deps)` (React's; a block body with a
   *    single return of an object literal counts too), with no spread in it.
   *
   * A function that makes the value it hands out itself is resolved too: a
   * hook such as useI18n (`return { language, t, tx, localize }`), or a
   * factory such as createDefaultEndpointResolver (the callers below ask
   * about a call written with no arguments, and about a call of a hook named
   * use… with arguments, as a provider composed of hooks makes; see
   * forwardedFunctions). Its one return statement
   * returns an object literal written in that statement, with no spread. Its
   * members are the functions the literal names where it stands (closures
   * of the function included), as for a provider's value, and there is no
   * default value. A function with more than one return, or whose literal
   * has a spread, is not resolved; a literal held in a variable first is not
   * taken for this shape (code between the two could change it).
   *
   * Returns { ok: true, rel, object, fallback, context, made? } (`fallback` is
   * the object literal given to createContext as its default, or null;
   * `context` is the context's name, or the hook's for a value the hook makes,
   * and `made` is true for such a value) or
   * { ok: false, why }. Cached per hook.
   */
  function contextValueOfHook(hookDef) {
    const key = `${hookDef.rel}@${hookDef.node.pos}`;
    if (contextCache.has(key)) return contextCache.get(key);
    const answer = (() => {
      const rel = hookDef.rel;
      const fail = (why) => ({ ok: false, why });
      const returns = ownReturns(hookDef.node);
      if (returns.length === 0) return fail('the hook returns nothing');
      const literals = returns.map((ret) => skipOuter(ret)).filter((e) => e && ts.isObjectLiteralExpression(e));
      if (literals.length > 0) {
        if (returns.length !== 1) return fail('the function has more than one return and returns an object literal');
        if (literals[0].properties.some((p) => ts.isSpreadAssignment(p))) return fail('the object the function returns has a spread');
        return { ok: true, rel, object: literals[0], fallback: null, context: hookDef.name, made: true };
      }
      let ctxName = null;
      for (const ret of returns) {
        let e = skipOuter(ret);
        if (e && ts.isIdentifier(e)) {
          const d = declarationOf(rel, e.text, ret);
          if (d.kind !== 'variable' || !d.decl || !ts.isIdentifier(d.decl.name) || !(d.list.flags & ts.NodeFlags.Const) || !isAncestor(hookDef.node, d.decl)) {
            return fail(`the hook returns ${e.text}, which is not a const of the hook`);
          }
          e = skipOuter(d.decl.initializer);
        }
        if (!e || !ts.isCallExpression(e) || !isReactExport(rel, dottedName(e.expression), 'useContext') || e.arguments.length !== 1) {
          return fail('the hook does not return useContext(…)');
        }
        const arg = skipOuter(e.arguments[0]);
        if (!ts.isIdentifier(arg)) return fail('useContext is not given a plain name');
        if (ctxName !== null && ctxName !== arg.text) return fail('the hook returns more than one context');
        ctxName = arg.text;
      }
      const sf = parse(rel);
      let ctxDecl = null;
      for (const st of sf.statements) {
        if (!ts.isVariableStatement(st)) continue;
        const d = st.declarationList.declarations.find((x) => ts.isIdentifier(x.name) && x.name.text === ctxName);
        if (!d) continue;
        if (!(st.declarationList.flags & ts.NodeFlags.Const)) return fail(`${ctxName} is not a const`);
        if (st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return fail(`${ctxName} is exported`);
        ctxDecl = d;
      }
      if (ctxDecl === null) return fail(`${ctxName} is not a top-level const of ${rel}`);
      const made = skipOuter(ctxDecl.initializer);
      if (!made || !ts.isCallExpression(made) || !isReactExport(rel, dottedName(made.expression), 'createContext')) return fail(`${ctxName} is not made by createContext`);
      const fallbackArg = made.arguments.length > 0 ? skipOuter(made.arguments[0]) : null;
      const fallback = fallbackArg && ts.isObjectLiteralExpression(fallbackArg) ? fallbackArg : null;
      const providers = [];
      let otherUse = null;
      walk(sf, (n) => {
        if (otherUse !== null) return false;
        if (ts.isExportDeclaration(n)) {
          const named = !n.moduleSpecifier && n.exportClause && ts.isNamedExports(n.exportClause) &&
            n.exportClause.elements.some((el) => (el.propertyName ?? el.name).text === ctxName);
          if (named) otherUse = `${ctxName} is exported`;
          return false;
        }
        if (ts.isExportAssignment(n)) {
          const e = skipOuter(n.expression);
          if (e && ts.isIdentifier(e) && e.text === ctxName) otherUse = `${ctxName} is exported`;
          return !otherUse;
        }
        if (ts.isTypeNode(n)) return false;
        if (!ts.isIdentifier(n) || n.text !== ctxName) return true;
        const p = n.parent;
        if (p === ctxDecl) return true;
        if (ts.isCallExpression(p) && p.arguments.length === 1 && skipOuter(p.arguments[0]) === n && isReactExport(rel, dottedName(p.expression), 'useContext')) return true;
        if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p)) {
          // A wrapped argument of useContext: `useContext(C as X)`.
          let up = p;
          while (up && (ts.isParenthesizedExpression(up) || ts.isAsExpression(up) || ts.isNonNullExpression(up))) up = up.parent;
          if (up && ts.isCallExpression(up) && isReactExport(rel, dottedName(up.expression), 'useContext')) return true;
        }
        if (ts.isPropertyAccessExpression(p) && p.expression === n && p.name.text === 'Provider' && p.parent &&
          (ts.isJsxOpeningElement(p.parent) || ts.isJsxSelfClosingElement(p.parent) || ts.isJsxClosingElement(p.parent)) && p.parent.tagName === p) {
          if (!ts.isJsxClosingElement(p.parent)) providers.push(p.parent);
          return true;
        }
        otherUse = `${ctxName} is used in another way at line ${lineOf(n)}`;
        return false;
      });
      if (otherUse !== null) return fail(otherUse);
      if (providers.length !== 1) return fail(`${ctxName}.Provider is rendered ${providers.length} times`);
      const provider = providers[0];
      const attrs = provider.attributes.properties;
      if (attrs.some((a) => ts.isJsxSpreadAttribute(a))) return fail(`${ctxName}.Provider takes a spread`);
      const valueAttr = attrs.find((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'value');
      if (!valueAttr || !valueAttr.initializer || !ts.isJsxExpression(valueAttr.initializer) || !valueAttr.initializer.expression) {
        return fail(`${ctxName}.Provider has no value={…}`);
      }
      let v = skipOuter(valueAttr.initializer.expression);
      if (ts.isIdentifier(v)) {
        const d = declarationOf(rel, v.text, provider);
        if (d.kind !== 'variable' || !d.decl || !ts.isIdentifier(d.decl.name) || !(d.list.flags & ts.NodeFlags.Const)) return fail(`the provided ${v.text} is not a const`);
        v = skipOuter(d.decl.initializer);
        if (v && ts.isCallExpression(v) && isReactExport(rel, dottedName(v.expression), 'useMemo') && v.arguments.length > 0) {
          const fn = skipOuter(v.arguments[0]);
          if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) return fail('useMemo is not given a function written in place');
          const rets = ownReturns(fn);
          if (rets.length !== 1) return fail('the useMemo function has more than one return');
          v = skipOuter(rets[0]);
        }
      }
      if (!v || !ts.isObjectLiteralExpression(v)) return fail('the provided value is not an object literal');
      if (v.properties.some((p) => ts.isSpreadAssignment(p))) return fail('the provided object has a spread');
      return { ok: true, rel, object: v, fallback, context: ctxName };
    })();
    contextCache.set(key, answer);
    return answer;
  }

  /** The functions an object literal's member `prop` holds, seen in `rel` (a shorthand or a plain name is resolved where it stands), or null. */
  function functionsOfMember(rel, object, prop, label, depth = 0) {
    const props = object.properties.filter((p) => propertyNameText(p.name) === prop);
    if (props.length !== 1) return null;
    const p = props[0];
    if (ts.isMethodDeclaration(p) && p.body) return [makeDef(rel, `${label}.${prop}`, p, p, [])];
    let target = null;
    if (ts.isShorthandPropertyAssignment(p)) target = p.name;
    else if (ts.isPropertyAssignment(p)) {
      const fn = functionValue(p.initializer);
      if (fn) return [makeDef(rel, `${label}.${prop}`, fn, p, [])];
      const e = skipOuter(p.initializer);
      if (e && ts.isIdentifier(e)) target = e;
    }
    if (target === null) return null;
    const b = resolveName(rel, target.text, p);
    if (b.kind === 'functions') return b.defs;
    return b.kind === 'unknown' ? forwardedFunctions(rel, target.text, p, depth + 1) : null;
  }

  /** Whether an object literal's member `prop` may hold a function (it is there and is not a plain value). */
  function mayHoldFunction(object, prop) {
    return object.properties.some((p) => propertyNameText(p.name) === prop && !(ts.isPropertyAssignment(p) && isPlainValue(p.initializer)));
  }

  /**
   * The context value a name stands for, when it is a `const` set to a call of
   * a context hook (`const wallet = useWallet()`), or to another such name
   * (`const { pair } = wc` where `const wc = useWalletConnect()`), seen from
   * `site`: { value } (see contextValueOfHook) with `property` set when the
   * name was taken out of it by destructuring (`const { signWith: s } =
   * useWallet()`: s is signWith), or null when the name is anything else.
   * A destructured name with a default (`{ signWith = other }`) or a rest
   * element is not resolved: what it holds is not only the provider's member.
   */
  function contextBindingOf(rel, name, site, depth = 0) {
    if (depth > 1) return null;
    const d = declarationOf(rel, name, site);
    if (d.kind !== 'variable' || !d.decl || !d.decl.initializer || !(d.list.flags & ts.NodeFlags.Const)) return null;
    let property = null;
    if (ts.isObjectBindingPattern(d.decl.name)) {
      const el = d.decl.name.elements.find((e) => ts.isIdentifier(e.name) && e.name.text === name);
      if (!el || el.initializer || el.dotDotDotToken) return null;
      property = propertyNameText(el.propertyName ?? el.name);
      if (property === null) return null;
    } else if (!ts.isIdentifier(d.decl.name)) return null;
    const init = skipOuter(d.decl.initializer);
    let value = null;
    if (init && ts.isCallExpression(init)) {
      const hook = functionOfCallee(rel, dottedName(init.expression), init);
      if (hook === null) return null;
      const v = contextValueOfHook(hook);
      if (!v.ok) return null;
      // A call with arguments is resolved only for a React hook (named use…) that makes the object it returns (a
      // composed hook): its members are the functions the object names where it is made, whatever the arguments.
      if (init.arguments.length > 0 && (v.made !== true || !HOOK_NAME.test(hook.name))) return null;
      value = v;
    } else if (init && ts.isIdentifier(init)) {
      const whole = contextBindingOf(rel, init.text, d.decl, depth + 1);
      if (whole === null || whole.property !== null) return null;
      value = whole.value;
    } else return null;
    return { value, property };
  }

  /** The functions of a context value's member `prop`, or null when it does not plainly hold a function (or the default value may hold one). */
  function contextMember(value, prop, depth = 0) {
    if (value.fallback && mayHoldFunction(value.fallback, prop)) return null;
    return functionsOfMember(value.rel, value.object, prop, value.context, depth);
  }

  // -------------------------------------------------------------------------
  // Hooks composed of hooks
  // -------------------------------------------------------------------------

  /** How deep forwardedFunctions follows names handed from one hook to another before it gives up. */
  const FORWARD_DEPTH = 8;

  /** The app's own code: every source file under src, and App.tsx and index.ts. */
  function appCodeList() {
    return [...scanTree('src'), ...['App.tsx', 'index.ts'].filter((f) => exists(f))];
  }

  const dynamicCache = new Map();
  const dynamicLoadsCached = (rel) => {
    if (!dynamicCache.has(rel)) dynamicCache.set(rel, dynamicLoadsOf(rel));
    return dynamicCache.get(rel);
  };
  const callSitesCache = new Map();
  /**
   * Every call of the top-level function declaration `fnNode` of `rel` in the
   * app's code ([{ rel, call }]), when each use of it is a direct call of
   * the function by a name that resolves to it. Null when it is not a named,
   * top-level, non-default function declaration, or when any use of it is
   * something else: handed on as a value, re-exported, or reachable in a way
   * this helper does not follow (a namespace import or a star export of its
   * file, or an import() of its file).
   */
  function directCallSites(rel, fnNode) {
    const key = `${rel}@${fnNode.pos}`;
    if (callSitesCache.has(key)) return callSitesCache.get(key);
    const answer = (() => {
      if (!ts.isFunctionDeclaration(fnNode) || !fnNode.name || !fnNode.parent || !ts.isSourceFile(fnNode.parent)) return null;
      if (fnNode.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) return null;
      const home = normalizeRel(rel);
      const sites = [];
      const isOurs = (fileRel, n) => {
        const b = resolveName(fileRel, n.text, n);
        return b.kind === 'functions' && b.defs.some((d) => d.rel === home && d.node === fnNode);
      };
      for (const f of appCodeList()) {
        const sf = parse(f);
        let bad = false;
        for (const st of sf.statements) {
          if (ts.isExportDeclaration(st) && st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier) &&
            resolveModule(f, st.moduleSpecifier.text) === home) bad = true;
          if (ts.isImportDeclaration(st) && st.importClause && !st.importClause.isTypeOnly && st.importClause.namedBindings &&
            ts.isNamespaceImport(st.importClause.namedBindings) && ts.isStringLiteralLike(st.moduleSpecifier) &&
            resolveModule(f, st.moduleSpecifier.text) === home) bad = true;
        }
        if (bad) return null;
        // An import() or require() of the file, or one whose specifier is not written out, could hand the function on.
        if (dynamicLoadsCached(f).some((d) => d.spec === '?' || (d.spec.startsWith('.') && resolveModule(f, d.spec) === home))) return null;
        if (f !== home && !imports(f).some((i) => !i.typeOnly && i.module.startsWith('.') && resolveModule(f, i.module) === home)) continue;
        walk(sf, (n) => {
          if (bad) return false;
          if (ts.isTypeNode(n) || ts.isImportDeclaration(n)) return false;
          if (!ts.isIdentifier(n)) return true;
          const p = n.parent;
          if (n === fnNode.name) return true;
          if (p && ((ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n) ||
            (ts.isBindingElement(p) && p.propertyName === n) || (ts.isMethodDeclaration(p) && p.name === n) ||
            (ts.isPropertyDeclaration(p) && p.name === n) || ts.isJsxAttribute(p))) return true;
          if (p && ts.isExportSpecifier(p)) {
            if (isOurs(f, n)) bad = true;
            return true;
          }
          if (!isOurs(f, n)) return true;
          if (p && ts.isCallExpression(p) && p.expression === n) sites.push({ rel: f, call: p });
          else bad = true;
          return true;
        });
        if (bad) return null;
      }
      return sites;
    })();
    callSitesCache.set(key, answer);
    return answer;
  }

  /**
   * For a name bound by the first parameter of a function, written as an
   * object pattern (`function useParts({ save })`): { fn, prop } (the
   * function and the property the name takes), or null for any other
   * parameter, a default value, a rest element or a nested pattern.
   */
  function destructuredParameter(rel, name, site) {
    const d = declarationOf(rel, name, site);
    if (d.kind !== 'parameter') return null;
    const param = d.param;
    const fn = param.parent;
    if (!fn || !fn.parameters || fn.parameters[0] !== param || !ts.isObjectBindingPattern(param.name)) return null;
    const el = param.name.elements.find((e) => ts.isIdentifier(e.name) && e.name.text === name);
    if (el === undefined || el.initializer !== undefined || el.dotDotDotToken !== undefined) return null;
    const prop = propertyNameText(el.propertyName ?? el.name);
    return prop === null ? null : { fn, prop };
  }

  /** The object literals every call of a parameter's function is given, with the property the parameter takes, or null (see directCallSites). */
  function argumentObjects(rel, name, site) {
    const dp = destructuredParameter(rel, name, site);
    if (dp === null) return null;
    const sites = directCallSites(rel, dp.fn);
    if (sites === null || sites.length === 0) return null;
    const out = [];
    for (const s of sites) {
      if (s.call.arguments.length !== 1) return null;
      const arg = skipOuter(s.call.arguments[0]);
      if (!arg || !ts.isObjectLiteralExpression(arg) || arg.properties.some((x) => ts.isSpreadAssignment(x))) return null;
      out.push({ rel: s.rel, object: arg, prop: dp.prop, label: `${dp.fn.name.text}(…)` });
    }
    return out;
  }

  /**
   * The plain name a parameter stands for (see argumentObjects), when the
   * function has exactly one call and that call gives the property as a plain
   * name (`useParts({ save })` or `useParts({ save: store })`): { rel, name,
   * site }, or null.
   */
  function forwardedArgumentName(rel, name, site, depth = 0) {
    if (depth > FORWARD_DEPTH) return null;
    const objs = argumentObjects(rel, name, site);
    if (objs === null || objs.length !== 1) return null;
    const { rel: at, object, prop } = objs[0];
    const props = object.properties.filter((x) => propertyNameText(x.name) === prop);
    if (props.length !== 1) return null;
    const x = props[0];
    if (ts.isShorthandPropertyAssignment(x)) return { rel: at, name: x.name.text, site: x };
    if (ts.isPropertyAssignment(x)) {
      const e = skipOuter(x.initializer);
      if (e && ts.isIdentifier(e)) return { rel: at, name: e.text, site: x };
    }
    return null;
  }

  /**
   * The plain name a destructured member of a composed hook's object stands
   * for (`const { ref } = useParts({ … })`, where useParts returns `{ ref }`):
   * { rel, name, site }, or null. Only a call with arguments is described
   * this way (a call without arguments keeps the description it has always
   * had: the hook's name and the member).
   */
  function madeMemberName(rel, name, site) {
    const d = declarationOf(rel, name, site);
    if (d.kind !== 'variable' || !d.decl || !d.decl.initializer || !(d.list.flags & ts.NodeFlags.Const) || !ts.isObjectBindingPattern(d.decl.name)) return null;
    const init = skipOuter(d.decl.initializer);
    if (!init || !ts.isCallExpression(init) || init.arguments.length === 0) return null;
    const el = d.decl.name.elements.find((e) => ts.isIdentifier(e.name) && e.name.text === name);
    if (el === undefined || el.initializer !== undefined || el.dotDotDotToken !== undefined) return null;
    const prop = propertyNameText(el.propertyName ?? el.name);
    const hook = functionOfCallee(rel, dottedName(init.expression), init);
    if (prop === null || hook === null || !HOOK_NAME.test(hook.name)) return null;
    const v = contextValueOfHook(hook);
    if (!v.ok || v.made !== true) return null;
    const props = v.object.properties.filter((x) => propertyNameText(x.name) === prop);
    if (props.length !== 1) return null;
    const x = props[0];
    if (ts.isShorthandPropertyAssignment(x)) return { rel: v.rel, name: x.name.text, site: x };
    if (ts.isPropertyAssignment(x)) {
      const e = skipOuter(x.initializer);
      if (e && ts.isIdentifier(e)) return { rel: v.rel, name: e.text, site: x };
    }
    return null;
  }

  /**
   * The functions a name that resolveName cannot resolve holds when hooks are
   * composed, or null:
   *
   *  - a name destructured from a context hook, or from a call (with or
   *    without arguments) of a function that makes the object it returns
   *    (contextBindingOf): the functions of that object's member;
   *  - a destructured parameter of a top-level function that is only ever
   *    called directly, each call given an object literal (argumentObjects):
   *    the functions every call gives that property, all of them, and null
   *    when any call gives something else.
   *
   * Names handed on from hook to hook are followed up to FORWARD_DEPTH steps.
   */
  function forwardedFunctions(rel, name, site, depth = 0) {
    if (depth > FORWARD_DEPTH) return null;
    const cb = contextBindingOf(rel, name, site);
    if (cb !== null) return cb.property !== null ? contextMember(cb.value, cb.property, depth) : null;
    const objs = argumentObjects(rel, name, site);
    if (objs === null) return null;
    const defs = [];
    for (const o of objs) {
      const fns = functionsOfMember(o.rel, o.object, o.prop, o.label, depth);
      if (fns === null) return null;
      defs.push(...fns);
    }
    return defs;
  }

  /** The member `prop` of an object binding: function defs to follow, or a binding it aliases. */
  function memberOf(binding, prop, seen = new Set()) {
    if (binding.kind === 'namespace') return resolveExport(binding.rel, prop, seen);
    if (binding.kind === 'object') {
      const m = binding.entry.members.get(prop);
      if (!m) return { kind: 'unknown' };
      if (m.alias) return resolveName(binding.rel, m.alias, m.at, seen);
      return { kind: 'functions', defs: [m] };
    }
    return { kind: 'unknown' };
  }

  /** For a call `hook().m()` of a context hook: the provider's functions of the member m, or null. */
  function contextMemberOfHookCall(rel, callNode) {
    const callee = skipOuter(callNode.expression);
    if (!callee || !ts.isPropertyAccessExpression(callee)) return null;
    const inner = skipOuter(callee.expression);
    if (!inner || !ts.isCallExpression(inner) || inner.arguments.length !== 0) return null;
    const hook = functionOfCallee(rel, dottedName(inner.expression), inner);
    if (hook === null) return null;
    const v = contextValueOfHook(hook);
    return v.ok ? contextMember(v, callee.name.text) : null;
  }

  /**
   * For a reference (a name used as a value, not called) to something taken
   * from a context: { defs, names } of the provider's functions it hands on,
   * or null. A destructured member (`onPress={removeWatchOnly}`) is that
   * member; a member read off the whole value (`run(wallet.signWith)`) is
   * that member; the whole value handed on (`run(wallet)`) is every function
   * of the provider's value, because whoever receives it may call any of
   * them. The whole value taken apart by a destructuring (`const { pair } =
   * wc`) is not counted here: each name taken out is followed where it is used.
   */
  function contextReference(rel, ref) {
    const cb = contextBindingOf(rel, ref.name, ref.node);
    if (cb === null) return null;
    if (cb.property !== null) {
      const fns = contextMember(cb.value, cb.property);
      return fns === null ? null : { defs: fns, names: [cb.property, ...fns.map((x) => x.name)] };
    }
    const p = ref.node.parent;
    if (p && ts.isPropertyAccessExpression(p) && p.expression === ref.node) {
      const fns = contextMember(cb.value, p.name.text);
      return fns === null ? null : { defs: fns, names: [`${ref.name}.${p.name.text}`, p.name.text, ...fns.map((x) => x.name)] };
    }
    if (p && ts.isVariableDeclaration(p) && p.initializer === ref.node && ts.isObjectBindingPattern(p.name)) return null;
    const defs = [];
    const names = [];
    for (const prop of cb.value.object.properties) {
      const key = propertyNameText(prop.name);
      if (key === null) continue;
      const fns = contextMember(cb.value, key);
      if (fns === null) continue;
      defs.push(...fns);
      names.push(`${cb.value.context}.${key}`, ...fns.map((x) => x.name));
    }
    return { defs, names };
  }

  // -------------------------------------------------------------------------
  // Reachability
  // -------------------------------------------------------------------------

  /**
   * Every name the function `name` of `rel` can reach. From the entry it
   * follows each call (and, unless `followReferences` is false, each function
   * passed on as a value) into functions of the same file and into named,
   * default and namespace imports of relative files, transitively. Every
   * called or referenced name is recorded, followed or not; package imports,
   * parameters, hook results and names in `stopAt` are recorded and not
   * followed. A name is recorded as written and, where an import renamed it
   * or an object or namespace import qualified it, under its original name
   * too (`sw` imported as `signWith as sw` is recorded as both).
   *
   * Returns { has(name), pathTo(name), names, functions, unresolved,
   * notFollowed }: pathTo gives the chain of call sites ('rel:line name')
   * from the entry to the first place `name` was reached (breadth first, so
   * the shortest); functions lists every function visited ('rel:line name');
   * unresolved lists relative imports that name no file.
   *
   * notFollowed lists every call and reference that was recorded and NOT
   * followed, because a check that says "X is not reachable" is only as
   * strong as what was followed. Each entry is { at: 'rel:line name', rel,
   * line, name, reason, module?, binding? }, one per place and name, and
   * `reason` is one of:
   *
   *   'package import'               a package's function or a member of a package's object
   *                                  (`module` names the package)
   *   'unresolved relative import'   a relative import that names no file (`module`)
   *   'stopped by stopAt'            a name the caller asked not to follow
   *   'unknown binding'              a plain call of a name that is not a function this helper
   *                                  can find: a parameter, a variable (such as a hook result),
   *                                  an imported class or value, or a global (`binding` says which)
   *   'member of an unknown object'  a call through an object whose members are not known
   *                                  here: a parameter, a variable, `this`, a global, an
   *                                  imported value, a call result, a chain of three or more
   *                                  names, or a member a known object does not define
   *                                  (`binding` describes the object's first name)
   *   'computed callee'              a call whose callee is not a chain of names
   *                                  (`fns[i]()`, `(a ?? b)()`, `getFn()()`, a dynamic `import()`)
   *   'object passed as a value'     a namespace import used as a value (`run(audit)`): its
   *                                  exports are not followed
   *
   * An object literal used as a value (`pay({ vault: sessionKeyVault })`) is
   * not listed: whoever receives it may call any of its members, so every
   * function member is followed. A function written inline as the callee
   * (`(async () => { … })()`) is not listed either: its body is part of the
   * function that holds it. Any other reference (a name used as a value, not
   * called) is listed only when it names a package import, an unresolved
   * import, a name in stopAt or a namespace. A reference to a parameter or a
   * variable is not listed: it is data, or a function that something calls,
   * and that call is itself listed where it happens.
   *
   * With `exported: true` the entry is the function `rel` exports under
   * `name`, found by findExported (through re-exports), instead of a function
   * `rel` defines itself; `within` cannot be combined with it.
   *
   * Throws when the entry is not found (see findFunction and findExported),
   * so the answer can never be empty by mistake.
   */
  function reach(rel, name, { within = null, stopAt = [], followReferences = true, exported = false } = {}) {
    return reachFrom(entryFunction(rel, name, { within, exported }), { stopAt, followReferences });
  }

  /** The entry of reach(): findExported(rel, name) when `exported`, else findFunction(rel, name, { within }). */
  function entryFunction(rel, name, { within = null, exported = false } = {}) {
    if (!exported) return findFunction(rel, name, { within });
    if (within !== null) throw new Error('source-query: { exported } and { within } cannot be combined: an export is a top-level name');
    return findExported(rel, name);
  }

  /**
   * reach() with the whole file as the entry: every call and reference in the
   * file (top-level code and every function in it) is the starting point, as
   * for a check that says "nothing this file runs can reach X".
   */
  function reachModule(rel, { stopAt = [], followReferences = true } = {}) {
    const r = normalizeRel(rel);
    const sf = parse(r);
    return reachFrom({ rel: r, name: '(module)', node: sf, line: 1 }, { stopAt, followReferences });
  }

  function reachFrom(entry, { stopAt, followReferences }) {
    const stop = new Set(stopAt);
    const reached = new Map();
    const visitedFns = new Set();
    const functionsSeen = [];
    const unresolved = new Set();
    const notFollowed = new Map();
    const queue = [{ def: entry, path: [`${entry.rel}:${entry.line} ${entry.name}`] }];

    const record = (names, path) => {
      for (const n of names) if (n && !reached.has(n)) reached.set(n, path);
    };
    const skip = (def, node, shownName, reason, extra = {}) => {
      const line = lineOf(node);
      const at = `${def.rel}:${line} ${shownName}`;
      if (!notFollowed.has(at)) notFollowed.set(at, { at, rel: def.rel, line, name: shownName, reason, ...extra });
    };
    /** Lists a binding that was not followed (functions are followed by follow()). */
    const skipBinding = (def, node, shownName, b, rootName, isCall) => {
      if (b.kind === 'package') skip(def, node, shownName, 'package import', { module: b.module });
      else if (b.kind === 'unresolved') skip(def, node, shownName, 'unresolved relative import', { module: b.module });
      else if (b.kind === 'namespace' && !isCall) skip(def, node, shownName, 'object passed as a value', { module: b.rel });
      else if ((b.kind === 'namespace' || b.kind === 'object') && isCall) skip(def, node, shownName, 'unknown binding', { binding: { kind: b.kind, module: b.rel } }); else if (b.kind === 'unknown' && isCall) skip(def, node, shownName, 'unknown binding', { binding: bindingOf(def.rel, rootName, node) });
    };
    const follow = (binding, path) => {
      if (binding.kind === 'functions') for (const def of binding.defs) queue.push({ def, path });
      else if (binding.kind === 'unresolved') unresolved.add(binding.module);
    };
    /** Every function member of an object literal used as a value (and what an alias member names). */
    const followMembers = (def, binding, path) => {
      for (const [prop, m] of binding.entry.members) {
        const step = [...path, `${binding.rel}:${lineOf(m.alias ? m.at : m.node)} ${binding.entry.decl.name.text}.${prop}`];
        if (m.alias) {
          const target = resolveName(binding.rel, m.alias, m.at);
          follow(target, step);
          skipBinding({ rel: binding.rel }, m.at, `${binding.entry.decl.name.text}.${prop}`, target, m.alias, false);
        } else follow({ kind: 'functions', defs: [m] }, step);
      }
    };
    /** The name an import of `rel` gave `local` in its own module, when the import renamed it (`signWith as sw`). */
    const originalNames = (rel, local) => {
      const imp = imports(rel).find((i) => i.local === local && !i.typeOnly);
      return imp && imp.imported !== local && imp.imported !== '*' && imp.imported !== 'default' ? [imp.imported] : [];
    };

    while (queue.length > 0) {
      const { def, path } = queue.shift();
      const key = `${def.rel}@${def.node.pos}-${def.node.end}`;
      if (visitedFns.has(key)) continue;
      visitedFns.add(key);
      functionsSeen.push(`${def.rel}:${def.line} ${def.name}`);

      for (const c of calls(def)) {
        if (c.name === null) {
          const step = [...path, `${def.rel}:${c.line} ${c.callee}`];
          const fromHook = contextMemberOfHookCall(def.rel, c.node);
          if (fromHook !== null) {
            // `useWallet().signWith()`: the provider's function of that name.
            const names = [c.callee, ...fromHook.map((x) => x.name)];
            record(names, step);
            if (names.some((n) => stop.has(n))) skip(def, c.node, c.callee, 'stopped by stopAt');
            else follow({ kind: 'functions', defs: fromHook }, step);
            continue;
          }
          record([c.callee], step);
          const root = chainRoot(c.node.expression);
          skip(def, c.node, c.callee, 'member of an unknown object', { binding: { kind: 'call result', ...(root !== null ? { root } : {}) } });
          continue;
        }
        const step = [...path, `${def.rel}:${c.line} ${c.name}`];
        const parts = c.name.split('.');
        if (parts.length === 1) {
          let b = resolveName(def.rel, c.name, c.node);
          const viaContext = [];
          if (b.kind === 'unknown') {
            // `const { signWith } = useWallet(); signWith()`: the provider's function of that name.
            const cb = contextBindingOf(def.rel, c.name, c.node);
            const fns = cb !== null && cb.property !== null ? contextMember(cb.value, cb.property) : null;
            if (fns !== null) {
              b = { kind: 'functions', defs: fns };
              viaContext.push(cb.property);
            } else if (cb === null) {
              // A hook's parameter (`function useParts({ save })`): the functions every call of the hook gives it.
              const given = forwardedFunctions(def.rel, c.name, c.node);
              if (given !== null) b = { kind: 'functions', defs: given };
            }
          }
          const names = [c.name, ...originalNames(def.rel, c.name), ...viaContext, ...b.kind === 'functions' ? b.defs.map((x) => x.name) : []];
          record(names, step);
          if (names.some((n) => stop.has(n))) skip(def, c.node, c.name, 'stopped by stopAt');
          else {
            follow(b, step);
            skipBinding(def, c.node, c.name, b, c.name, true);
          }
        } else if (parts.length === 2 && parts[0] !== 'this') {
          const base = resolveName(def.rel, parts[0], c.node);
          const qualified = [c.name, ...originalNames(def.rel, parts[0]).map((o) => `${o}.${parts[1]}`)];
          let member = memberOf(base, parts[1]);
          if (base.kind === 'unknown') {
            // `const wallet = useWallet(); wallet.signWith()`: the provider's function of that name.
            const cb = contextBindingOf(def.rel, parts[0], c.node);
            const fns = cb !== null && cb.property === null ? contextMember(cb.value, parts[1]) : null;
            if (fns !== null) {
              member = { kind: 'functions', defs: fns };
              qualified.push(parts[1]);
            }
          }
          if (member.kind === 'functions') qualified.push(...member.defs.map((x) => x.name));
          if (base.kind === 'namespace') qualified.push(parts[1]);
          record(qualified, step);
          if (base.kind === 'unresolved') unresolved.add(base.module);
          if (qualified.some((n) => stop.has(n))) skip(def, c.node, c.name, 'stopped by stopAt');
          else {
            follow(member, step);
            if (base.kind === 'package' || base.kind === 'unresolved') skipBinding(def, c.node, c.name, base, parts[0], true);
            else if (member.kind === 'package' || member.kind === 'unresolved') skipBinding(def, c.node, c.name, member, parts[0], true);
            else if (member.kind !== 'functions') {
              const binding = base.kind === 'unknown' ? bindingOf(def.rel, parts[0], c.node) : { kind: base.kind, module: base.rel };
              skip(def, c.node, c.name, 'member of an unknown object', { binding });
            }
          }
        } else if (parts.length === 2 && parts[0] === 'this' && methodOfThis(def.rel, c.node, parts[1])) {
          // `this.m()` inside a method of a class, where the class itself defines m: that method.
          const m = methodOfThis(def.rel, c.node, parts[1]);
          record([c.name, m.name], step);
          if ([c.name, m.name].some((n) => stop.has(n))) skip(def, c.node, c.name, 'stopped by stopAt');
          else follow({ kind: 'functions', defs: [m] }, step);
        } else {
          record([c.name], step);
          const root = c.name.split('.')[0];
          const base = root === 'this' ? { kind: 'unknown' } : resolveName(def.rel, root, c.node);
          if (base.kind === 'package' || base.kind === 'unresolved') skipBinding(def, c.node, c.name, base, root, true);
          else skip(def, c.node, c.name, 'member of an unknown object', { binding: base.kind === 'unknown' ? bindingOf(def.rel, root, c.node) : { kind: base.kind, module: base.rel ?? null } });
        }
      }

      // Calls that calls() cannot name at all: `fns[i]()`, `(a ?? b)()`, `getFn()()`, `import('./x')`.
      walk(def.node, (n) => {
        if (ts.isTypeNode(n)) return false;
        if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
          const callee = skipOuter(n.expression);
          if (callee && callee.kind === ts.SyntaxKind.ImportKeyword) {
            const spec = n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) ? n.arguments[0].text : '?';
            if (spec !== '?' && !spec.startsWith('.')) skip(def, n, `import(${spec})`, 'package import', { module: spec });
            else skip(def, n, `import(${spec})`, 'computed callee');
          } else if (dottedName(callee) === null && !ts.isPropertyAccessExpression(callee) && callee.kind !== ts.SyntaxKind.SuperKeyword &&
            !ts.isArrowFunction(callee) && !ts.isFunctionExpression(callee)) {
            skip(def, n, `(${normalized(callee).slice(0, 60)})()`, 'computed callee');
          }
        }
        return true;
      });

      if (followReferences) {
        for (const ref of references(def)) {
          const step = [...path, `${def.rel}:${ref.line} ${ref.name}`];
          let b = resolveName(def.rel, ref.name, ref.node);
          const names = [ref.name, ...originalNames(def.rel, ref.name)];
          if (b.kind === 'unknown') {
            // A function taken from a context and handed on as a value: the provider's function.
            const viaContext = contextReference(def.rel, ref);
            if (viaContext !== null) {
              b = { kind: 'functions', defs: viaContext.defs };
              names.push(...viaContext.names);
            } else if (contextBindingOf(def.rel, ref.name, ref.node) === null) {
              // A hook's parameter handed on as a value: the functions every call of the hook gives it.
              const given = forwardedFunctions(def.rel, ref.name, ref.node);
              if (given !== null) {
                b = { kind: 'functions', defs: given };
                names.push(...given.map((x) => x.name));
              }
            }
          }
          record(names, step);
          if (b.kind === 'unresolved') unresolved.add(b.module);
          if (names.some((n) => stop.has(n))) {
            if (b.kind !== 'unknown') skip(def, ref.node, ref.name, 'stopped by stopAt');
          } else {
            follow(b, step);
            if (b.kind === 'object') followMembers(def, b, step);
            skipBinding(def, ref.node, ref.name, b, ref.name, false);
          }
        }
      }
    }

    return {
      has: (n) => reached.has(n),
      pathTo: (n) => reached.get(n) ?? null,
      names: [...reached.keys()],
      functions: functionsSeen,
      unresolved: [...unresolved],
      notFollowed: [...notFollowed.values()],
    };
  }

  /**
   * Every member name the sources under `paths` (folders or single files)
   * may give a function value: methods and properties of object literals and
   * classes, shorthand properties, `x.name = …` assignments and JSX
   * attributes (which become a component's props). A member whose value is
   * plainly not a function (a string, number, boolean, null, template, regular
   * expression, array or object literal) is left out. A call `x.m()` through
   * an object this helper cannot see can run app code only if some app
   * source defines a member `m`; that is what this set is for. Cached per
   * query.
   */
  const memberSets = new Map();
  function definedMemberNames(paths = APP_CODE) {
    const key = paths.join('\n');
    if (memberSets.has(key)) return memberSets.get(key);
    const out = new Set();
    for (const p of paths) {
      const files = SOURCE_FILE.test(p) ? (exists(p) ? [normalizeRel(p)] : []) : scanTree(p);
      for (const f of files) for (const n of memberNamesOf(parse(f))) out.add(n);
    }
    memberSets.set(key, out);
    return out;
  }

  /**
   * The shared rule by which a check leaves a not-followed place out of the
   * list it pins, because the place plainly cannot hide a call into the app:
   *
   *  1. a package import (`reason` 'package import'): a package does not
   *     import the app's modules, so it can run app code only through a
   *     function the app hands it, and a function handed on is followed
   *     where it is handed on. `keepPackages` lists package name prefixes
   *     that stay in the list anyway, for a check whose forbidden thing a
   *     package could do itself (the engine, @shiba-wallet/*, talks to nodes
   *     and bundlers);
   *  2. a call of, or through, a global that is an ECMAScript built-in
   *     (BUILT_IN_GLOBALS: JSON, Math, Promise, Object, setTimeout and the
   *     like; never console or fetch);
   *  3. the setter of React's useState or useReducer (the second name of the
   *     array taken from it);
   *  4. a call through an object this helper cannot see (`x.m()`, `f().m()`)
   *     where no app source defines a member named `m` (definedMemberNames
   *     over src/ and the app's root files), so that the call can only run
   *     a built-in's or a package's method.
   *
   * None of these applies to a call rooted at the global object (globalThis,
   * global, window or self), however it is spelled (`globalThis.x.m()`,
   * `(globalThis as any).x?.m()`, `globalThis['x'].m()`, `g.x.m()` after
   * `const g = globalThis`, `globalThis.f().m()`): any code may have put a
   * function there under any name, so such a call always stays in the list.
   *
   * A check whose forbidden thing is itself a package or a global looks for
   * it before this rule is applied (see reachAudit).
   */
  function cannotHide(entry, { keepPackages = [] } = {}) {
    const b = entry.binding ?? null;
    if (entry.reason === 'package import') return !keepPackages.some((p) => String(entry.module).startsWith(p));
    const root = entry.name.split('.')[0];
    // A call through the global object can reach anything any code put there (`(globalThis as any).gate?.ask()`).
    if (GLOBAL_OBJECTS.has(root) || (b && (GLOBAL_OBJECTS.has(String(b.init ?? '').split('.')[0]) || GLOBAL_OBJECTS.has(b.root)))) return false;
    if (b && b.kind === 'global' && BUILT_IN_GLOBALS.has(root)) return true;
    if (entry.reason === 'unknown binding' && b && b.kind === 'variable' && b.position === 1 && b.fromModule === 'react' &&
      /(^|\.)use(State|Reducer)$/.test(String(b.from))) return true;
    if (entry.reason === 'member of an unknown object') {
      const last = entry.name.split('.').pop();
      if (!definedMemberNames().has(last)) return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Modules, names and uses
  // -------------------------------------------------------------------------

  /** Whether an import declaration loads its module at run time (TypeScript erases one that imports types only). */
  function isValueImport(st) {
    const clause = st.importClause;
    if (!clause) return true;
    if (clause.isTypeOnly) return false;
    if (clause.name) return true;
    const nb = clause.namedBindings;
    if (!nb) return false;
    if (ts.isNamespaceImport(nb)) return true;
    return nb.elements.length === 0 || nb.elements.some((el) => !el.isTypeOnly);
  }

  /** The dynamic loads in a tree: `import('x')` and `require('x')` (the specifier, or '?' when it is not a literal). */
  function dynamicLoadsOf(rel) {
    const out = [];
    walk(parse(rel), (n) => {
      if (ts.isTypeNode(n)) return false;
      if (ts.isCallExpression(n)) {
        const callee = skipOuter(n.expression);
        const isImport = callee.kind === ts.SyntaxKind.ImportKeyword;
        const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
        if (isImport || isRequire) {
          const arg = n.arguments[0];
          out.push({ rel, line: lineOf(n), spec: arg && ts.isStringLiteralLike(arg) ? arg.text : '?', how: isImport ? 'import()' : 'require()' });
        }
      }
      return true;
    });
    return out;
  }

  /**
   * Every load of a module that the file `rel` makes at run time: { rel, line,
   * module, how }, where `how` is 'import' (an import declaration, also a
   * bare `import 'x'` and one whose names are all marked `type`, since
   * whether a build erases that one depends on its settings), 'export from'
   * (a re-export), 'import =' (`import x = require('x')`), 'import()' or
   * 'require()'. Only `import type …` and `export type … from` are left out:
   * every build erases those. A dynamic load whose specifier is not a string
   * literal has `module` '?'.
   */
  function loadsOf(rel) {
    const r = normalizeRel(rel);
    const sf = parse(r);
    const out = [];
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) && ts.isStringLiteralLike(st.moduleSpecifier) && !(st.importClause && st.importClause.isTypeOnly)) {
        out.push({ rel: r, line: lineOf(st), module: st.moduleSpecifier.text, how: 'import' });
      } else if (ts.isExportDeclaration(st) && !st.isTypeOnly && st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier)) {
        out.push({ rel: r, line: lineOf(st), module: st.moduleSpecifier.text, how: 'export from' });
      } else if (ts.isImportEqualsDeclaration(st) && !st.isTypeOnly && ts.isExternalModuleReference(st.moduleReference)) {
        const e = st.moduleReference.expression;
        out.push({ rel: r, line: lineOf(st), module: e && ts.isStringLiteralLike(e) ? e.text : '?', how: 'import =' });
      }
    }
    for (const d of dynamicLoadsOf(r)) out.push({ rel: r, line: d.line, module: d.spec, how: d.how });
    return out;
  }

  /**
   * What loading `rel` loads at run time, following its static value imports
   * and re-exports of relative files (type-only imports are erased and not
   * followed): { files, packages, dynamic, unresolved }. files are the
   * relative files loaded, `rel` first; packages every static value import of
   * a package, { rel, line, module }; dynamic every `import()` and `require()`
   * in those files, { rel, line, spec, how }, which this function does not
   * follow; unresolved relative imports that name no file, { rel, line, module }.
   */
  function importClosure(rel) {
    const start = normalizeRel(rel);
    parse(start);
    const files = [];
    const seen = new Set();
    const packages = [];
    const dynamic = [];
    const unresolvedList = [];
    const queue = [start];
    while (queue.length > 0) {
      const r = queue.shift();
      if (seen.has(r)) continue;
      seen.add(r);
      files.push(r);
      for (const st of parse(r).statements) {
        let spec = null;
        if (ts.isImportDeclaration(st) && ts.isStringLiteralLike(st.moduleSpecifier) && isValueImport(st)) spec = st.moduleSpecifier.text;
        else if (ts.isExportDeclaration(st) && !st.isTypeOnly && st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier)) spec = st.moduleSpecifier.text;
        if (spec === null) continue;
        if (!spec.startsWith('.')) {
          packages.push({ rel: r, line: lineOf(st), module: spec });
          continue;
        }
        const target = resolveModule(r, spec);
        if (target === null) unresolvedList.push({ rel: r, line: lineOf(st), module: spec });
        else queue.push(target);
      }
      dynamic.push(...dynamicLoadsOf(r));
    }
    return { files, packages, dynamic, unresolved: unresolvedList };
  }

  /**
   * The identifiers and string texts a file's code uses (comments are not
   * code, so a name in a comment is not seen): { identifiers: Set,
   * strings: [{ text, line }] }. Every identifier counts, whether it is
   * called, read, declared, imported or a property name.
   */
  function namesIn(rel) {
    const identifiers = new Set();
    const strings = [];
    walk(parse(rel), (n) => {
      if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) identifiers.add(n.text);
      else if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) strings.push({ text: n.text, line: lineOf(n) });
      return true;
    });
    return { identifiers, strings };
  }

  /**
   * Every use of the name `name` in a file, outside type positions: { line,
   * kind, callee? }, where kind is 'import' (the import that binds it),
   * 'call' (`name()`), 'member' (`name.x`, read or called; `member` is x),
   * 'argument' (handed to a call; `callee` is the call's dotted name) or
   * 'value' (any other use as a value: stored, returned, spread).
   */
  function usesOf(rel, name) {
    const out = [];
    walk(parse(rel), (n) => {
      if (ts.isTypeNode(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) return false;
      if (!ts.isIdentifier(n) || n.text !== name) return true;
      const p = n.parent;
      const line = lineOf(n);
      if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) out.push({ line, kind: 'import' });
      else if ((ts.isPropertyAccessExpression(p) && p.name === n) || (p.name === n && !ts.isShorthandPropertyAssignment(p)) || p.propertyName === n) return true;
      else if (ts.isCallExpression(p) && skipOuter(p.expression) === n) out.push({ line, kind: 'call' });
      else if (ts.isPropertyAccessExpression(p) && p.expression === n) out.push({ line, kind: 'member', member: p.name.text });
      else if (ts.isCallExpression(p) && p.arguments.includes(n)) out.push({ line, kind: 'argument', callee: dottedName(p.expression) });
      else out.push({ line, kind: 'value' });
      return true;
    });
    return out;
  }

  /**
   * The text of `rel` with `statement` put first in the body of the function
   * `name` (or, when `name` is null, at the end of the file), and
   * `importLine` put before the file's first statement. For a check's
   * mutant: a call moved out of an entry into a new file and called from the
   * entry. An arrow function with an expression body gets a block. `name`
   * may also be a definition found by findFunction or findExported, which
   * must then be one of `rel` itself. Throws when the function is not found.
   */
  function withCallInjected(rel, name, { importLine = '', statement, within = null }) {
    const r = normalizeRel(rel);
    const text = textOf(r);
    const sf = parse(r);
    const edits = [];
    if (importLine) edits.push({ at: sf.statements.length > 0 ? sf.statements[0].getStart(sf) : 0, insert: `${importLine}\n` });
    if (name === null) edits.push({ at: text.length, insert: `\n${statement}\n` });
    else {
      if (typeof name !== 'string' && name.rel !== r) throw new Error(`source-query: the function ${name.name} is defined in ${name.rel}, not in ${r}`);
      const fn = typeof name === 'string' ? findFunction(r, name, { within }).node : nodeOf(name);
      const body = fn.body;
      if (!body) throw new Error(`source-query: function ${typeof name === 'string' ? name : name.name} in ${r} has no body`);
      if (ts.isBlock(body)) edits.push({ at: body.getStart(sf) + 1, insert: `\n${statement}\n` });
      else {
        edits.push({ at: body.getStart(sf), insert: `{\n${statement}\nreturn (` });
        edits.push({ at: body.getEnd(), insert: ');\n}' });
      }
    }
    let out = text;
    for (const e of edits.sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.insert + out.slice(e.at);
    return out;
  }

  // -------------------------------------------------------------------------
  // The string tables (src/i18n/en.ts and es.ts), read by structure
  // -------------------------------------------------------------------------

  const catalogCache = new Map();
  /**
   * One string table as Map key -> { text, line }, read from the object
   * literal of its exported const (`export const en = { … } as const`). Every
   * entry must be a property with a string key and a string literal value:
   * anything else (a spread, a computed key, a value that is a name, a call
   * or a template with a substitution) throws, as does a key written twice,
   * so a check can never be answered from part of a table.
   */
  function catalogTable(lang) {
    if (!Object.hasOwn(CATALOG_TABLES, lang)) throw new Error(`source-query: no string table for the language "${lang}" (known: ${Object.keys(CATALOG_TABLES).join(', ')})`);
    if (catalogCache.has(lang)) return catalogCache.get(lang);
    const { rel, name } = CATALOG_TABLES[lang];
    const sf = parse(rel);
    let object = null;
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st) || !st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      const d = st.declarationList.declarations.find((x) => ts.isIdentifier(x.name) && x.name.text === name);
      if (!d) continue;
      const init = skipOuter(d.initializer);
      if (!init || !ts.isObjectLiteralExpression(init)) throw new Error(`source-query: the string table ${name} of ${rel} is not an object literal`);
      object = init;
    }
    if (object === null) throw new Error(`source-query: ${rel} exports no string table ${name}`);
    const table = new Map();
    for (const p of object.properties) {
      const where = `${rel}:${lineOf(p)}`;
      if (!ts.isPropertyAssignment(p) || !(ts.isStringLiteralLike(p.name) || ts.isIdentifier(p.name))) {
        throw new Error(`source-query: the string table entry at ${where} is not a plain property with a string key`);
      }
      const value = skipOuter(p.initializer);
      if (!value || !ts.isStringLiteralLike(value)) throw new Error(`source-query: the string table entry ${p.name.text} at ${where} is not a string literal`);
      if (table.has(p.name.text)) throw new Error(`source-query: the string table entry ${p.name.text} is written twice in ${rel} (lines ${table.get(p.name.text).line}, ${lineOf(p)})`);
      table.set(p.name.text, { text: value.text, line: lineOf(p) });
    }
    catalogCache.set(lang, table);
    return table;
  }

  /**
   * The entry `key` in every table: { key, en, es, lines } where a language
   * whose table lacks the entry has null, and `lines` gives each table's line.
   * Throws when the English table lacks the key: t() cannot name such a key
   * (its parameter's type is the English table's keys).
   */
  function catalogEntry(key) {
    const out = { key, lines: {} };
    for (const lang of Object.keys(CATALOG_TABLES)) {
      const e = catalogTable(lang).get(key);
      out[lang] = e ? e.text : null;
      out.lines[lang] = e ? e.line : null;
    }
    if (out.en === null) throw new Error(`source-query: no string-table entry ${key} in ${CATALOG_TABLES.en.rel}`);
    return out;
  }

  /**
   * The sentence the key `key` shows in `lang`, as the app's lookup
   * (translateFrom in src/i18n/index.ts) gives it: the entry of that
   * language's table when the table has one, even an empty string, else the
   * English entry. Placeholders: without `params` the template is returned
   * with its `{name}` placeholders as written; with `params` they are filled
   * as the app's fill() does (a `{name}` with no own property in params is
   * left as written; a parameter the template does not name is ignored).
   * Throws for a key the English table lacks and for an unknown language.
   *
   * An entry whose English a screen shows from an engine value (a sentence
   * exported by packages/*, translated by exact match) is read from the table
   * like any other: whether the engine's text still equals it is not checked
   * here (check-i18n ties those entries to the engine's values).
   */
  function catalogText(key, lang = 'en', params = undefined) {
    const entry = catalogEntry(key);
    if (!Object.hasOwn(CATALOG_TABLES, lang)) catalogTable(lang);
    const own = entry[lang];
    const template = typeof own === 'string' ? own : entry.en;
    return params === undefined ? template : fillTemplate(template, params);
  }

  /** The English table's keys in table order (the keys t() can be called with). */
  function catalogKeysAll() {
    return [...catalogTable('en').keys()];
  }

  /**
   * The keys whose sentence in `lang` (with the English fallback, as
   * catalogText gives it) is exactly `text`, placeholders compared as
   * written, in table order. Empty when none is.
   */
  function catalogKeys(text, lang = 'en') {
    return catalogKeysAll().filter((k) => catalogText(k, lang) === text);
  }

  const matcherCache = new Map();
  /**
   * The keys whose sentence in `lang` matches `sentence` as a whole with each
   * `{name}` placeholder standing for any non-empty text (a name used twice
   * must stand for the same text both times): [{ key, params }] in table
   * order, `params` holding the text each placeholder stood for. A sentence
   * with no placeholder matches only itself. When a sentence can be split in
   * more than one way, `params` is the split that gives the earlier
   * placeholders the shortest text.
   */
  function catalogMatches(sentence, lang = 'en') {
    const out = [];
    for (const key of catalogKeysAll()) {
      const template = catalogText(key, lang);
      const cacheKey = `${lang}|${key}|${template}`;
      if (!matcherCache.has(cacheKey)) matcherCache.set(cacheKey, templateMatcher(template));
      const { re, names } = matcherCache.get(cacheKey);
      const m = re.exec(sentence);
      if (!m) continue;
      const params = {};
      names.forEach((n, i) => {
        params[n] = m[i + 1];
      });
      out.push({ key, params });
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Style literals
  // -------------------------------------------------------------------------

  /** Whether `rel` is one of `exclude` (a file, or a folder and everything under it). */
  function excluded(rel, exclude) {
    return exclude.some((x) => {
      const e = normalizeRel(x).replace(/\/$/, '');
      return rel === e || rel.startsWith(`${e}/`);
    });
  }

  /** The source files under `paths` (folders or single files), less `exclude`, sorted and without repeats. */
  function filesUnder(paths, exclude) {
    const list = new Set();
    for (const p of Array.isArray(paths) ? paths : [paths]) {
      const files = SOURCE_FILE.test(p) && !DECLARATION_FILE.test(p) ? (exists(p) ? [normalizeRel(p)] : []) : scanTree(p);
      for (const f of files) if (!excluded(f, exclude)) list.add(f);
    }
    return [...list].sort();
  }

  /**
   * Where a value sits, for the style scans: 'StyleSheet.create' (inside the
   * argument of a `StyleSheet.create(…)` call), 'style prop' (inside a JSX
   * attribute, or an object property, named `style` or `…Style`, such as
   * `contentContainerStyle`, or the props of createElement), 'jsx attribute'
   * (inside any other JSX attribute, such as `color="…"`), or 'other' (any
   * other object, such as a plain const or a function's return value).
   */
  function styleContextOf(node) {
    let nearest = null;
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isCallExpression(p) && /(^|\.)StyleSheet\.create$/.test(dottedName(p.expression) ?? '') && p.arguments.some((a) => isAncestor(a, node))) return 'StyleSheet.create';
      if (nearest === null && ts.isJsxAttribute(p)) nearest = STYLE_PROP.test(p.name.getText(p.getSourceFile())) ? 'style prop' : 'jsx attribute';
      if (nearest === null && ts.isPropertyAssignment(p) && p.initializer && isAncestor(p.initializer, node) && STYLE_PROP.test(propertyNameText(p.name) ?? '')) nearest = 'style prop';
    }
    return nearest ?? 'other';
  }

  /**
   * The literals an expression can evaluate to, through `as`, parentheses,
   * the branches of `c ? a : b` and both sides of `a ?? b` and `a || b` (the
   * right side of `a && b`): [{ node, value, form }], `form` 'literal' when
   * the expression is the literal itself, 'conditional' when it is one of the
   * values a conditional or a logical operator can give. A literal is a
   * number (also negative), a string, or a template without substitutions.
   */
  function literalsOf(expr, form = 'literal') {
    const e = skipOuter(expr);
    if (!e) return [];
    if (ts.isNumericLiteral(e)) return [{ node: e, value: Number(e.text), form }];
    if (ts.isPrefixUnaryExpression(e) && ts.isNumericLiteral(e.operand) &&
      (e.operator === ts.SyntaxKind.MinusToken || e.operator === ts.SyntaxKind.PlusToken)) {
      return [{ node: e, value: (e.operator === ts.SyntaxKind.MinusToken ? -1 : 1) * Number(e.operand.text), form }];
    }
    if (ts.isStringLiteralLike(e)) return [{ node: e, value: e.text, form }];
    if (ts.isConditionalExpression(e)) return [...literalsOf(e.whenTrue, 'conditional'), ...literalsOf(e.whenFalse, 'conditional')];
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken) return [...literalsOf(e.left, 'conditional'), ...literalsOf(e.right, 'conditional')];
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) return literalsOf(e.right, 'conditional');
    }
    return [];
  }

  /** The key of a style object's own property, also a quoted one; null for a computed key. */
  const styleKeyOf = (p) => (ts.isPropertyAssignment(p) ? propertyNameText(p.name) : null);

  /** The name of the style an object literal is (`box` in `StyleSheet.create({ box: { … } })`), or null. */
  function styleNameOf(object) {
    const p = object.parent;
    return p && ts.isPropertyAssignment(p) && p.initializer === object ? propertyNameText(p.name) : null;
  }

  /**
   * Every place under `paths` (a folder, a file, or a list of them; less the
   * files and folders in `exclude`) where an object literal sets one of the
   * style `properties` (a RegExp tested on the key; default
   * STYLE_LITERAL_PROPERTIES: fontSize, lineHeight, fontWeight, padding*,
   * margin*, gap, rowGap, columnGap, borderRadius and the corner radii) to a
   * literal (see literalsOf): in StyleSheet.create, in an inline
   * `style={{…}}` (also inside an array or a conditional), in createElement's
   * props and in any other object, each row saying which (see
   * styleContextOf). Type positions are skipped. A value that is a name, a
   * member, a call or a computation is not a literal and is not listed.
   *
   * Rows: { rel, line, property, value, shown, form, context, style }, in
   * file and text order; `shown` is the value as a summary key (a number as
   * written by String(), a string in double quotes, so 600 and "600" differ);
   * `style` is the name of the StyleSheet entry or the property that holds
   * the object, or null.
   */
  function styleLiterals(paths, { properties = STYLE_LITERAL_PROPERTIES, exclude = [] } = {}) {
    const out = [];
    for (const rel of filesUnder(paths, exclude)) {
      walk(parse(rel), (n) => {
        if (ts.isTypeNode(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) return false;
        if (!ts.isObjectLiteralExpression(n)) return true;
        for (const p of n.properties) {
          const key = styleKeyOf(p);
          if (key === null || !properties.test(key)) continue;
          for (const lit of literalsOf(p.initializer)) {
            out.push({ rel, line: lineOf(lit.node), property: key, value: lit.value, shown: shownValue(lit.value), form: lit.form,
              context: styleContextOf(n), style: styleNameOf(n) });
          }
        }
        return true;
      });
    }
    return out;
  }

  /**
   * Every colour literal under `paths` (less `exclude`): a string in the code
   * (not in a type, an import or export specifier, a property key, or JSX
   * text) that is written as a colour (`#rgb`, `#rgba`, `#rrggbb`,
   * `#rrggbbaa`, `rgb(…)`, `rgba(…)`, `hsl(…)`, `hsla(…)`) wherever it
   * stands, and any string literal (such as 'white' or 'transparent') that
   * is the value, directly or through a conditional (see literalsOf), of a
   * property or a JSX attribute whose name is a colour (`color`,
   * `backgroundColor`, `placeholderTextColor`, `underlineColorAndroid`; see
   * COLOUR_PROPERTY). Rows: { rel, line, property, value, shown, why,
   * context }, `property` being the colour property or attribute it is the
   * value of (null for a colour text elsewhere, such as in an array), `why`
   * 'colour text' or 'colour property'.
   */
  function colourLiterals(paths, { exclude = [] } = {}) {
    const out = [];
    for (const rel of filesUnder(paths, exclude)) {
      const seen = new Set();
      const add = (node, property, why) => {
        if (seen.has(node)) return;
        seen.add(node);
        out.push({ rel, line: lineOf(node), property, value: node.text, shown: shownValue(node.text), why, context: styleContextOf(node) });
      };
      walk(parse(rel), (n) => {
        if (ts.isTypeNode(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return false;
        let name = null;
        let value = null;
        if (ts.isPropertyAssignment(n)) {
          name = propertyNameText(n.name);
          value = n.initializer;
        } else if (ts.isJsxAttribute(n) && n.initializer) {
          name = n.name.getText(n.getSourceFile());
          value = ts.isJsxExpression(n.initializer) ? n.initializer.expression : n.initializer;
        }
        if (name !== null && value && COLOUR_PROPERTY.test(name)) {
          for (const lit of literalsOf(value)) if (typeof lit.value === 'string') add(lit.node, name, 'colour property');
        }
        if (ts.isStringLiteralLike(n) && COLOUR_TEXT.test(n.text)) {
          const p = n.parent;
          const isKey = p && (ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p)) && p.name === n;
          if (!isKey) add(n, colourPropertyOf(n), 'colour text');
        }
        return true;
      });
    }
    return out.sort((a, b) => (a.rel === b.rel ? a.line - b.line : a.rel < b.rel ? -1 : 1));
  }

  /** The colour property or attribute whose value (through conditionals) a string is, or null. */
  function colourPropertyOf(node) {
    let e = node;
    while (e.parent && (ts.isParenthesizedExpression(e.parent) || ts.isAsExpression(e.parent) || ts.isConditionalExpression(e.parent) ||
      (ts.isBinaryExpression(e.parent) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(e.parent.operatorToken.kind)) ||
      ts.isJsxExpression(e.parent))) e = e.parent;
    const p = e.parent;
    let name = null;
    if (p && ts.isPropertyAssignment(p) && p.initializer === e) name = propertyNameText(p.name);
    else if (p && ts.isJsxAttribute(p) && p.initializer === e) name = p.name.getText(p.getSourceFile());
    return name !== null && COLOUR_PROPERTY.test(name) ? name : null;
  }

  // -------------------------------------------------------------------------
  // JSX
  // -------------------------------------------------------------------------

  function enclosingFunctionName(node) {
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isFunctionDeclaration(p) && p.name) return p.name.text;
      if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p))) {
        let up = p.parent;
        while (up && ts.isCallExpression(up)) up = up.parent;
        if (up && ts.isVariableDeclaration(up) && ts.isIdentifier(up.name)) return up.name.text;
      }
    }
    return null;
  }

  /** The visible text of an element's direct children: JSX text with spacing collapsed, an expression as `{normalized}`. */
  function childTextOf(element) {
    if (!ts.isJsxElement(element)) return '';
    const parts = [];
    for (const child of element.children) {
      if (ts.isJsxText(child)) {
        const t = child.text.replace(/\s+/g, ' ').trim();
        if (t) parts.push(t);
      } else if (ts.isJsxExpression(child) && child.expression) parts.push(`{${normalized(child.expression)}}`);
    }
    return parts.join(' ');
  }

  function elementRecord(rel, opening) {
    const element = ts.isJsxSelfClosingElement(opening) ? opening : opening.parent;
    const attributes = new Map();
    const spreads = [];
    for (const a of opening.attributes.properties) {
      if (ts.isJsxSpreadAttribute(a)) {
        spreads.push(normalized(a.expression));
      } else {
        const attrName = a.name.getText(opening.getSourceFile());
        const init = a.initializer;
        let value;
        if (!init) value = { kind: 'true', text: 'true' };
        else if (ts.isStringLiteral(init)) value = { kind: 'string', text: init.text };
        else if (ts.isJsxExpression(init)) value = init.expression ? { kind: 'expression', text: normalized(init.expression) } : { kind: 'empty', text: '' };
        else value = { kind: 'expression', text: normalized(init) };
        attributes.set(attrName, value);
      }
    }
    return {
      rel,
      tag: opening.tagName.getText(opening.getSourceFile()),
      line: lineOf(opening),
      within: enclosingFunctionName(opening),
      attributes,
      spreads,
      childText: childTextOf(element),
      node: opening,
      element,
      has: (n) => attributes.has(n),
      text: (n) => (attributes.has(n) ? attributes.get(n).text : null),
    };
  }

  function collectElements(rel, root, tag) {
    const out = [];
    walk(root, (n) => {
      if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText(n.getSourceFile()) === tag) {
        out.push(elementRecord(rel, n));
      }
      return true;
    });
    return out;
  }

  /** Every JSX element `<tag …>` of a file, in source order. */
  function jsxElements(rel, tag) {
    const r = normalizeRel(rel);
    return collectElements(r, parse(r), tag);
  }

  /** The elements `<tag …>` inside another element (found by jsxElements), not counting the element itself. */
  function jsxElementsWithin(record, tag) {
    return collectElements(record.rel, record.element, tag).filter((e) => e.node !== record.node);
  }

  /**
   * The nearest JSX element that contains `record`, also across a render
   * callback (`{rows.map((r) => <Row … />)}` inside a `<View>`), or null at
   * the top of a tree.
   *
   * With `{ throughLocal: true }` an element placed among the children of a
   * local wrapper (localWrapper: a component of the same file that places its
   * children in one element of its own) has for its parent the element of
   * the wrapper that holds `{children}`, and the walk goes on from there up
   * the wrapper's own tree and then from where the wrapper is used. Such a
   * record carries `usedAt`, the uses of wrappers it was reached through,
   * innermost first. A parent that is a component of the same file which
   * cannot be seen through, or that receives the element in an attribute,
   * is returned as it is with `opaque` saying why: a check that walks up
   * must treat it as unknown, not as an element with those attributes.
   */
  function parentElement(record, { throughLocal = false } = {}) {
    if (throughLocal) return parentThroughLocal(record.rel, record.element, record.usedAt ?? [], 0);
    for (let p = record.element.parent; p; p = p.parent) {
      if (ts.isJsxElement(p)) return elementRecord(record.rel, p.openingElement);
    }
    return null;
  }

  /** How many local wrappers parentElement sees through in one step before it gives up (a component that wraps itself). */
  const WRAPPER_DEPTH = 8;

  /** parentElement with { throughLocal }: the element `node` sits in, `usedAt` the wrapper uses it was reached through. */
  function parentThroughLocal(rel, node, usedAt, depth) {
    for (let p = node.parent; p; p = p.parent) {
      if (!ts.isJsxElement(p)) continue;
      const parent = { ...elementRecord(rel, p.openingElement), usedAt };
      const w = localWrapper(rel, parent.tag);
      if (w === null) return parent;
      if (node.pos < p.openingElement.end) return { ...parent, opaque: `<${parent.tag}> is a component of this file and the element is given to it in an attribute` };
      if (w.why !== null) return { ...parent, opaque: `<${parent.tag}> is a component of this file that ${w.why}` };
      if (depth >= WRAPPER_DEPTH) return { ...parent, opaque: `<${parent.tag}>: components of this file wrap each other more than ${WRAPPER_DEPTH} deep` };
      // The children land where the wrapper places them: in its holding element, or, when it places them at the top of
      // what it returns, among the children of whatever holds the wrapper itself.
      if (w.holder === null) return parentThroughLocal(rel, p, usedAt, depth + 1);
      return parentThroughLocal(rel, w.holder.expression, [parent, ...usedAt], depth + 1);
    }
    if (usedAt.length > 0) return parentThroughLocal(rel, usedAt[0].element, usedAt.slice(1), depth);
    return null;
  }

  /**
   * The local wrapper a JSX tag names: a function component written at the
   * top of the same file (`function Card(…)`, or a const set to an arrow
   * function, also inside memo or forwardRef; an imported one is not seen
   * through, since its source is another file's), that takes its
   * children (`{ children }` destructured, or `props.children`) and places
   * them exactly once, as `{children}` written among the children of JSX.
   * Returns null when the tag names no function of the file; otherwise
   * { rel, name, line, holder, why }: `holder` is the element record of the
   * nearest element around that `{children}` inside the component, with
   * `expression` the JSX expression itself (null when the component places
   * them at the top of what it returns); `why` is null, or says why the
   * component cannot be seen through (it takes no children, places them
   * more than once or in another form, or hands its props on whole).
   */
  function localWrapper(rel, tag) {
    const r = normalizeRel(rel);
    if (!/^[A-Z][A-Za-z0-9_$]*$/.test(tag)) return null;
    let fn = null;
    for (const st of parse(r).statements) {
      if (ts.isFunctionDeclaration(st) && st.name && st.name.text === tag && st.body) fn = st;
      else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (ts.isIdentifier(d.name) && d.name.text === tag && d.initializer && functionValue(d.initializer)) fn = functionValue(d.initializer);
        }
      }
    }
    if (fn === null || !fn.body) return null;
    const answer = (why, holder = null) => ({ rel: r, name: tag, line: lineOf(fn), holder, why });
    const param = fn.parameters[0];
    if (!param) return answer('takes no props, so it places no children');
    const placements = [];
    const others = [];
    const placedAsChild = (n) => {
      const e = n.parent;
      return e && ts.isJsxExpression(e) && e.expression === n && (ts.isJsxElement(e.parent) || ts.isJsxFragment(e.parent));
    };
    if (ts.isObjectBindingPattern(param.name)) {
      const el = param.name.elements.find((e) => !e.dotDotDotToken && propertyNameText(e.propertyName ?? e.name) === 'children');
      if (!el || !ts.isIdentifier(el.name)) return answer('does not take its children by name');
      const local = el.name.text;
      walk(fn.body, (n) => {
        if (!ts.isIdentifier(n) || n.text !== local) return true;
        const p = n.parent;
        if ((ts.isPropertyAccessExpression(p) && p.name === n) || ((ts.isPropertyAssignment(p) || ts.isJsxAttribute(p)) && p.name === n)) return true;
        (placedAsChild(n) ? placements : others).push(n);
        return true;
      });
    } else if (ts.isIdentifier(param.name)) {
      const props = param.name.text;
      walk(fn.body, (n) => {
        if (!ts.isIdentifier(n) || n.text !== props) return true;
        const p = n.parent;
        if ((ts.isPropertyAccessExpression(p) && p.name === n) || ((ts.isPropertyAssignment(p) || ts.isJsxAttribute(p)) && p.name === n)) return true;
        if (!(ts.isPropertyAccessExpression(p) && p.expression === n)) others.push(n);
        else if (p.name.text === 'children') (placedAsChild(p) ? placements : others).push(p);
        return true;
      });
      if (others.some((n) => ts.isIdentifier(n) && n.text === props)) return answer('hands its props on whole');
    } else return answer('does not take its children by name');
    if (others.length > 0) return answer(`uses its children other than as {children} (line ${lineOf(others[0])})`);
    if (placements.length !== 1) return answer(`places its children ${placements.length} times`);
    const expression = placements[0].parent;
    for (let p = expression.parent; p && p !== fn; p = p.parent) {
      if (ts.isJsxElement(p)) return answer(null, { ...elementRecord(r, p.openingElement), expression });
    }
    return answer(null, null);
  }

  /** Every .ts and .tsx file under `dir` (relative to the root), sorted; `visit(rel, sourceFile)` is called for each when given. */
  function scanTree(dir, visit = null) {
    const d = normalizeRel(dir).replace(/\/$/, '');
    const found = new Set();
    for (const r of over.keys()) if (r.startsWith(`${d}/`) && SOURCE_FILE.test(r) && !DECLARATION_FILE.test(r)) found.add(r);
    if (memory) {
      for (const r of memory.keys()) if (r.startsWith(`${d}/`) && SOURCE_FILE.test(r) && !DECLARATION_FILE.test(r)) found.add(r);
    } else {
      const walkDir = (rel) => {
        const abs = join(root, rel);
        if (!existsSync(abs)) return;
        for (const entry of readdirSync(abs, { withFileTypes: true })) {
          if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
          const childRel = `${rel}/${entry.name}`;
          if (entry.isDirectory()) walkDir(childRel);
          else if (SOURCE_FILE.test(entry.name) && !DECLARATION_FILE.test(entry.name)) found.add(childRel);
        }
      };
      walkDir(d);
    }
    const list = [...found].sort();
    if (visit) for (const r of list) visit(r, parse(r));
    return list;
  }

  /**
   * The JavaScript files under `dir` (.js, .jsx, .mjs, .cjs), which scanTree
   * and every query here leave out: a scan of the tree that says "no file
   * does X" pins this list, because it cannot see into these files.
   */
  function scriptsNotScanned(dir) {
    const d = normalizeRel(dir).replace(/\/$/, '');
    const OTHER = /\.(jsx?|mjs|cjs)$/;
    const found = new Set();
    for (const r of over.keys()) if (r.startsWith(`${d}/`) && OTHER.test(r)) found.add(r);
    if (memory) {
      for (const r of memory.keys()) if (r.startsWith(`${d}/`) && OTHER.test(r)) found.add(r);
    } else {
      const walkDir = (rel) => {
        const abs = join(root, rel);
        if (!existsSync(abs)) return;
        for (const entry of readdirSync(abs, { withFileTypes: true })) {
          if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
          const childRel = `${rel}/${entry.name}`;
          if (entry.isDirectory()) walkDir(childRel);
          else if (OTHER.test(entry.name)) found.add(childRel);
        }
      };
      walkDir(d);
    }
    return [...found].sort();
  }

  /** jsxElements over every source file under `dir`. */
  function jsxElementsIn(dir, tag) {
    return scanTree(dir).flatMap((r) => jsxElements(r, tag));
  }

  const self = {
    root,
    exists,
    text: textOf,
    parse,
    imports,
    resolveModule,
    findFunction,
    findExported,
    calls,
    callsInOrder,
    reach,
    reachModule,
    definedMemberNames,
    cannotHide,
    importClosure,
    dynamicLoads: dynamicLoadsOf,
    loadsOf,
    scriptsNotScanned,
    namesIn,
    usesOf,
    withCallInjected,
    catalogEntry,
    catalogText,
    catalogKeys,
    catalogMatches,
    catalogAllKeys: catalogKeysAll,
    styleLiterals,
    colourLiterals,
    jsxElements,
    jsxElementsIn,
    jsxElementsWithin,
    parentElement,
    localWrapper,
    scanTree,
    lineOf,
    normalized,
  };
  /** The same tree with `extra` files replaced or added (nothing written to disk); unchanged trees are reused. */
  self.withOverlay = (extra) => createSourceQuery({
    root,
    files: memory ? Object.fromEntries(memory) : null,
    overlay: { ...Object.fromEntries(over), ...extra },
    base: self,
  });
  return self;
}

/** The key under which reachAudit lists a not-followed place: its name and reason, without the place, so a move does not change it. */
export function blindSpotKey(entry) {
  const b = entry.binding;
  let how = entry.reason;
  if (entry.module) how += ` ${entry.module}`;
  if (b) {
    how += `: ${b.kind}`;
    if (b.from) how += ` from ${b.from}`;
    if (b.property) how += ` .${b.property}`;
  }
  return `${entry.name} (${how})`;
}

/**
 * The verdict of a check that says "nothing forbidden is reachable from this
 * entry", over a result of reach() or reachModule():
 *
 *   forbidden(name)   true for a forbidden name. It is asked about every name
 *                     reach recorded (followed or not, under the name written
 *                     and the name an import gave it), and, for every
 *                     not-followed place, its package, its destructured
 *                     property (`{ signWith: s } = useWallet()`), the call
 *                     that made its value and the plain name it was set to
 *                     (`const out = console`), so a forbidden package, a
 *                     renamed hook member or a global under another name is
 *                     found too.
 *   forbiddenFile(rel) optional: true for a file none of whose functions may be
 *                     reached (`src/wallet/storage.ts` for "no path into the
 *                     storage module"); every function visited is asked about.
 *   ignore(entry)     true for a not-followed place that plainly cannot hide a
 *                     forbidden call (usually the query's cannotHide).
 *   expected          the keys (blindSpotKey) of the not-followed places a
 *                     person has looked at and accepted.
 *
 * Returns { ok, hits, blindSpots, added, gone, hitText, blindText }: hits are
 * the forbidden names with the path by which each was reached; added are
 * not-followed places whose key is not in `expected` (a person has to look
 * at each before it is added); gone are expected keys no longer seen (the
 * list is kept exact, so it can be trusted as the list of what the check
 * cannot see).
 */
export function reachAudit(result, { forbidden, forbiddenFile = null, ignore = () => false, expected = [] }) {
  const hits = [];
  const seen = new Set();
  const hit = (name, path) => {
    if (seen.has(name)) return;
    seen.add(name);
    hits.push({ name, path });
  };
  for (const n of result.names) if (forbidden(n)) hit(n, result.pathTo(n));
  if (forbiddenFile !== null) {
    for (const f of result.functions) {
      const rel = f.slice(0, f.indexOf(':'));
      if (!forbiddenFile(rel)) continue;
      const name = f.slice(f.indexOf(' ') + 1);
      hit(`${name} (a function of ${rel})`, result.pathTo(name) ?? [f]);
    }
  }
  for (const e of result.notFollowed) {
    const facts = [e.module, e.binding?.property, e.binding?.from, e.binding?.init, e.binding?.module].filter((x) => typeof x === 'string');
    for (const f of facts) if (forbidden(f)) hit(`${f} (at ${e.at})`, [e.at]);
  }
  const byKey = new Map();
  for (const e of result.notFollowed) {
    if (ignore(e)) continue;
    const k = blindSpotKey(e);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(e.at);
  }
  const want = new Set(expected);
  const added = [...byKey.keys()].filter((k) => !want.has(k)).sort();
  const gone = [...want].filter((k) => !byKey.has(k)).sort();
  const hitText = hits.map((h) => `${h.name} reached by ${(h.path ?? []).join(' -> ')}`).join('; ');
  const blindText = [
    ...added.map((k) => `NEW, a person has to look: ${k} at ${byKey.get(k).join(', ')}`),
    ...gone.map((k) => `no longer seen (remove it from the list): ${k}`),
  ].join('; ');
  return { ok: hits.length === 0 && added.length === 0 && gone.length === 0, hits, blindSpots: [...byKey.keys()].sort(), added, gone, hitText, blindText };
}

/**
 * The mutants that a check saying "nothing forbidden is reachable from this
 * entry" must catch, as overlays for createSourceQuery (nothing is written to
 * disk). The forbidden call moves out of the entry:
 *
 *   direct    written in the entry itself (what a text pin of the entry catches)
 *   moved     into a new file next to the entry, whose function the entry calls
 *   renamed   the same, with the forbidden name imported under another name
 *             (`import { x as y }`), or, for a global, taken into a variable first
 *   passed    the same, with the new file's function handed on as a value by
 *             the entry (`setTimeout(movedCall, 0)`), never called by it
 *
 * `rel` and `entry` name the entry (`entry` null: the whole file, and the
 * statement goes at its end); `within` as for findFunction. `forbidden` is
 * { name, from, call } for an export of a module (`from` is the import
 * specifier as written in the entry's folder) or { global, call } for a
 * global; `call(name)` writes the forbidden expression with the name it is
 * given. Returns { direct, moved, renamed, passed }, each a map of path to
 * text.
 *
 * With `exported: true` the entry is the function `rel` exports under
 * `entry` (findExported): the mutants change the file that defines it, which
 * may be another file behind a re-export, and the new file sits next to that
 * one. A relative `from` is still written as seen from `rel`'s folder; it is
 * rewritten for the defining file's folder.
 */
export function movedCallMutants(q, { rel, entry, within = null, exported = false, forbidden }) {
  const def = exported && entry !== null ? q.findExported(rel, entry) : null;
  if (def !== null && within !== null) throw new Error('source-query: { exported } and { within } cannot be combined: an export is a top-level name');
  const home = def !== null ? def.rel : normalizeRel(rel);
  const dir = posix.dirname(home);
  const helperRel = `${dir}/moved-call-mutant.ts`;
  let from = forbidden.from;
  if (def !== null && typeof from === 'string' && from.startsWith('.')) {
    const target = posix.normalize(posix.join(posix.dirname(normalizeRel(rel)), from));
    from = posix.relative(dir, target);
    if (!from.startsWith('.')) from = `./${from}`;
  }
  const importOf = (local) => (forbidden.global ? '' : `import { ${forbidden.name === local ? local : `${forbidden.name} as ${local}`} } from '${from}';\n`);
  const plainName = forbidden.global ?? forbidden.name;
  const helper = (local) => {
    const alias = forbidden.global && local !== plainName ? `const ${local} = ${plainName};\n` : '';
    return `${importOf(local)}${alias}export function movedCall(): unknown {\n  return ${forbidden.call(local)};\n}\n`;
  };
  const inject = (statement, importLine) => q.withCallInjected(home, def ?? entry, { importLine, statement, within });
  const useHelper = "import { movedCall } from './moved-call-mutant';";
  return {
    direct: { [home]: inject(`void (${forbidden.call(plainName)});`, importOf(plainName).trim()) },
    moved: { [home]: inject('movedCall();', useHelper), [helperRel]: helper(plainName) },
    renamed: { [home]: inject('movedCall();', useHelper), [helperRel]: helper('renamedForMutant') },
    passed: { [home]: inject('setTimeout(movedCall, 0);', useHelper), [helperRel]: helper(plainName) },
  };
}

const MUTANT_WORDS = {
  direct: 'written in the entry itself',
  moved: 'moved into a new file that the entry calls',
  renamed: 'moved into a new file, under another name',
  passed: 'moved into a new file whose function the entry hands on as a value',
};

/**
 * The rows of one "nothing forbidden is reachable" check, as [name, ok,
 * detail] for a suite's check function:
 *
 *   1. from the entry (`entry`, or the whole file `rel` when entry is null)
 *      no name that `forbidden` accepts is reachable, following calls
 *      across files (reach or reachModule, then reachAudit);
 *   2. the places it could not follow, less those cannotHide leaves out
 *      (with `keepPackages`), are exactly `expected`: a new one fails and
 *      asks a person to look, a vanished one fails until it is struck;
 *   3. to 6. each of the four mutants of movedCallMutants (with `mutant` as
 *      its forbidden call) makes the forbidden name reachable; `mutant` may
 *      be a list of such calls, each with its four rows.
 *
 * `forbiddenFile`, as for reachAudit, also forbids every function of a file.
 *
 * `stopAt` names deliberate boundaries, as for reach(): a function the
 * check does not look behind because its own behaviour is checked where it
 * is defined. The caller says why in a comment, and should add a row of its
 * own showing that the boundary is used (see boundaryRow).
 *
 * `exported: true` names the entry as the function `rel` exports under
 * `entry` (reach's `exported`, findExported), so the rule keeps naming it by
 * the file that exports it when it is defined behind a re-export; the
 * mutants then change the defining file (see movedCallMutants).
 *
 * `label` starts every row's name. A query that throws fails its row; it
 * never passes.
 */
export function reachCheckRows(q, { label, rel, entry = null, within = null, exported = false, stopAt = [], forbidden, forbiddenFile = null, keepPackages = [], mutant, expected, listName }) {
  const run = (qq) => (entry === null ? qq.reachModule(rel, { stopAt }) : qq.reach(rel, entry, { within, stopAt, exported }));
  const where = entry === null ? `anything ${rel} runs` : exported ? `${entry} (exported by ${rel})` : `${entry} (${rel})`;
  const rows = [];
  try {
    const v = reachAudit(run(q), { forbidden, forbiddenFile, ignore: (e) => q.cannotHide(e, { keepPackages }), expected });
    rows.push([`${label}: nothing forbidden is reachable from ${where}, following calls across files`, v.hits.length === 0, v.hitText]);
    rows.push([`${label}: what the check cannot follow is the reviewed list ${listName}`, v.added.length === 0 && v.gone.length === 0, v.blindText]);
  } catch (e) {
    rows.push([`${label}: nothing forbidden is reachable from ${where}`, false, `threw: ${e && e.message}`]);
    return rows;
  }
  // One mutant spec, or several (each named in its rows) when the rule forbids things a single call cannot stand for.
  const specs = Array.isArray(mutant) ? mutant : [mutant];
  for (const spec of specs) {
    const named = Array.isArray(mutant) ? ` (${spec.global ?? spec.name})` : '';
    let mutants;
    try {
      mutants = movedCallMutants(q, { rel, entry, within, exported, forbidden: spec });
    } catch (e) {
      rows.push([`${label}: mutants built${named}`, false, `threw: ${e && e.message}`]);
      continue;
    }
    for (const [kind, overlay] of Object.entries(mutants)) {
      let caught = false;
      let why = 'the forbidden name was not reached';
      try {
        caught = reachAudit(run(q.withOverlay(overlay)), { forbidden, forbiddenFile }).hits.length > 0;
      } catch (e) {
        why = `threw: ${e && e.message}`;
      }
      rows.push([`${label}: mutant caught, the forbidden call ${MUTANT_WORDS[kind]}${named}`, caught, caught ? '' : why]);
    }
  }
  return rows;
}

/** The app's own code, as scanned by a "which files load this package" check: every source file under src, and App.tsx and index.ts. */
function appCodeFiles(q) {
  return [...q.scanTree('src'), ...['App.tsx', 'index.ts'].filter((f) => q.exists(f))];
}

/**
 * The rows of a check that pins which files of the app load the package
 * `pkg` (or a path inside it, `pkg/…`) at run time, as [name, ok, detail]:
 *
 *   1. the files that load it (q.loadsOf over every source file: imports,
 *      re-exports, `import =`, import() and require()) are exactly `expected`;
 *   2. the scan sees every load: no import() or require() in the app has a
 *      specifier that is not a string literal, and src holds no JavaScript
 *      file (which the scan does not read);
 *   3. to 7. a new file that loads the package is caught, whether it imports
 *      it, imports one of its names under another name, re-exports it, or
 *      loads it by import() or by require().
 *
 * `label` starts every row's name.
 */
export function packageLoadRows(q, { label, pkg, expected }) {
  const want = JSON.stringify([...expected].sort());
  const loaders = (qq) => [...new Set(appCodeFiles(qq).filter((f) => qq.loadsOf(f).some((l) => l.module === pkg || l.module.startsWith(`${pkg}/`))))].sort();
  const rows = [];
  try {
    const found = loaders(q);
    rows.push([`${label}: ${pkg} is loaded at run time by ${expected.join(', ')} and no other file (scan of every source file)`, JSON.stringify(found) === want, JSON.stringify(found)]);
    const computed = appCodeFiles(q).flatMap((f) => q.loadsOf(f).filter((l) => l.module === '?').map((l) => `${l.rel}:${l.line}`));
    const scripts = q.scriptsNotScanned('src');
    rows.push([`${label}: the scan sees every load (no import() or require() of a computed name, no JavaScript file under src)`,
      computed.length === 0 && scripts.length === 0, JSON.stringify([computed, scripts])]);
  } catch (e) {
    rows.push([`${label}: ${pkg} is loaded at run time by ${expected.join(', ')} and no other file`, false, `threw: ${e && e.message}`]);
    return rows;
  }
  const NEW = 'src/wallet/moved-call-mutant.ts';
  const mutants = [
    ['a new file imports it', `import * as Moved from '${pkg}';
export const moved = Moved;
`],
    ['a new file imports one of its names under another name', `import { default as renamedForMutant } from '${pkg}';
export const moved = renamedForMutant;
`],
    ['a new file re-exports it', `export * from '${pkg}';
`],
    ['a new file loads it by import()', `export const moved = () => import('${pkg}');
`],
    ['a new file loads it by require()', `export const moved = () => require('${pkg}');
`],
  ];
  for (const [what, text] of mutants) {
    let caught = false;
    let why = 'the new file was not seen';
    try {
      caught = JSON.stringify(loaders(q.withOverlay({ [NEW]: text }))) !== want;
    } catch (e) {
      why = `threw: ${e && e.message}`;
    }
    rows.push([`${label}: mutant caught, ${what}`, caught, caught ? '' : why]);
  }
  return rows;
}

/**
 * What the file `rel` takes from the places `from` names, one entry per name:
 * { file, module, name, line }. The name is the imported name of a named
 * import ('type X' when it is marked type, also under `import type { … }`),
 * 'default' or '*' for a default or namespace import, '(loaded)' for a bare
 * `import 'x'`, 'export X' or 'export *' for a re-export, 'import =' for
 * `import x = require('x')`, and 'import()' or 'require()' for a dynamic load
 * whose specifier is a string. `from` is { packages, folders, files }: a
 * package (or a path inside it, 'pkg/…'), a file under one of the folders, or
 * one of the files (each a path relative to the root). A relative specifier
 * that names no file is placed by its path.
 */
function takenFrom(q, rel, from) {
  const stripped = (path) => path.replace(/\.(tsx?|jsx?|mjs|cjs)$/, '');
  const placeOf = (spec) => {
    if (!spec.startsWith('.')) return from.packages.some((p) => spec === p || spec.startsWith(`${p}/`));
    const target = q.resolveModule(rel, spec) ?? posix.normalize(posix.join(posix.dirname(rel), spec));
    return from.files.some((f) => stripped(target) === stripped(f)) || from.folders.some((d) => target.startsWith(`${d}/`));
  };
  const out = [];
  const add = (spec, line, names) => {
    if (placeOf(spec)) for (const name of names) out.push({ file: rel, module: spec, name, line });
  };
  for (const st of q.parse(rel).statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteralLike(st.moduleSpecifier)) {
      const c = st.importClause;
      if (!c) {
        add(st.moduleSpecifier.text, q.lineOf(st), ['(loaded)']);
        continue;
      }
      const all = c.isTypeOnly ? 'type ' : '';
      const names = [];
      if (c.name) names.push(`${all}default`);
      const nb = c.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) names.push(`${all}*`);
      if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) names.push(`${all || (el.isTypeOnly ? 'type ' : '')}${(el.propertyName ?? el.name).text}`);
      add(st.moduleSpecifier.text, q.lineOf(st), names);
    } else if (ts.isExportDeclaration(st) && st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier)) {
      const all = st.isTypeOnly ? 'type ' : '';
      const names = st.exportClause && ts.isNamedExports(st.exportClause)
        ? st.exportClause.elements.map((e) => `export ${all || (e.isTypeOnly ? 'type ' : '')}${(e.propertyName ?? e.name).text}`)
        : [`export ${all}*`];
      add(st.moduleSpecifier.text, q.lineOf(st), names);
    } else if (ts.isImportEqualsDeclaration(st) && ts.isExternalModuleReference(st.moduleReference) && ts.isStringLiteralLike(st.moduleReference.expression)) {
      add(st.moduleReference.expression.text, q.lineOf(st), ['import =']);
    }
  }
  for (const d of q.dynamicLoads(rel)) if (d.spec !== '?') add(d.spec, d.line, [d.how]);
  return out;
}

/**
 * The rows of a check that the files under the folder `dir` take from the
 * places `from` names (see takenFrom) only what `allowed` lists, name by
 * name, as [name, ok, detail]:
 *
 *   1. every name a file of `dir` takes from those places is an entry of
 *      `allowed`;
 *   2. every entry of `allowed` is still taken, so a name no longer taken is
 *      struck from the list rather than left as a hole;
 *   3. no file of `dir` loads a module by a computed name (that could be any
 *      place);
 *   4. the rule catches its mutants, each made in an overlay of the tree: a
 *      new file of `dir` importing a name from each package, from a file of
 *      each folder and from each file; one more name imported by the file of
 *      the first entry of `allowed` from its module; and a new file that
 *      re-exports, loads by import() and imports only for the effect from a
 *      file of the first folder.
 *
 * `allowed` is [{ file, module, names, why }]: `module` as the file writes
 * it, `names` as takenFrom names them, `why` the reason the name stays.
 * `label` starts every row's name.
 */
export function importRuleRows(q, { label, dir, from, allowed }) {
  const places = { packages: from.packages ?? [], folders: from.folders ?? [], files: from.files ?? [] };
  const placesText = [...places.packages, ...places.folders, ...places.files].join(', ');
  const key = (file, module, name) => `${file} | ${module} | ${name}`;
  const allowedKeys = new Set(allowed.flatMap((a) => a.names.map((n) => key(a.file, a.module, n))));
  const found = (qq) => qq.scanTree(dir).flatMap((f) => takenFrom(qq, f, places));
  const unlisted = (list) => list.filter((e) => !allowedKeys.has(key(e.file, e.module, e.name)));
  const rows = [];
  try {
    const now = found(q);
    const extra = unlisted(now);
    rows.push([`${label}: every name the files of ${dir} take from ${placesText} is a named exception (${allowedKeys.size} names)`,
      extra.length === 0, extra.map((e) => `${e.file}:${e.line} ${e.name} from ${e.module}`).join('; ')]);
    const nowKeys = new Set(now.map((e) => key(e.file, e.module, e.name)));
    const stale = [...allowedKeys].filter((k) => !nowKeys.has(k));
    rows.push([`${label}: every named exception is still taken (a name no longer taken is struck from the list)`, stale.length === 0, stale.join('; ')]);
    const computed = q.scanTree(dir).flatMap((f) => q.dynamicLoads(f).filter((d) => d.spec === '?').map((d) => `${d.rel}:${d.line}`));
    rows.push([`${label}: no file of ${dir} loads a module by a computed name`, computed.length === 0, computed.join('; ')]);
  } catch (e) {
    rows.push([`${label}: every name the files of ${dir} take from ${placesText} is a named exception`, false, `threw: ${e && e.message}`]);
    return rows;
  }
  const NEW = `${dir}/import-rule-mutant.ts`;
  const specTo = (target) => {
    const r = posix.relative(dir, target).replace(/\.(tsx?|jsx?|mjs|cjs)$/, '');
    return r.startsWith('.') ? r : `./${r}`;
  };
  const mutants = [];
  for (const p of places.packages) mutants.push([`a new file imports a name from ${p}`, { [NEW]: `import { Mutant } from '${p}';\nexport const m = Mutant;\n` }]);
  const folderFile = (d) => q.scanTree(d)[0] ?? null;
  for (const d of places.folders) {
    const f = folderFile(d);
    mutants.push([`a new file imports a name from a file of ${d}`, f === null ? null : { [NEW]: `import { Mutant } from '${specTo(f)}';\nexport const m = Mutant;\n` }]);
  }
  for (const f of places.files) mutants.push([`a new file imports a name from ${f}`, { [NEW]: `import { Mutant } from '${specTo(f)}';\nexport const m = Mutant;\n` }]);
  const first = allowed[0] ?? null;
  mutants.push([`${first ? first.file : 'the first exception\'s file'} imports one more name from ${first ? first.module : 'its module'}`,
    first === null || !q.exists(first.file) ? null : { [first.file]: `import { MutantExtra } from '${first.module}';\n${q.text(first.file)}` }]);
  const firstFolderFile = places.folders.length > 0 ? folderFile(places.folders[0]) : null;
  for (const [what, text] of [
    ['re-exports a name', (spec) => `export { Mutant } from '${spec}';\n`],
    ['loads it by import()', (spec) => `export const m = () => import('${spec}');\n`],
    ['imports it only for its effect', (spec) => `import '${spec}';\n`],
  ]) {
    mutants.push([`a new file ${what} of a file of ${places.folders[0] ?? '(no folder)'}`, firstFolderFile === null ? null : { [NEW]: text(specTo(firstFolderFile)) }]);
  }
  for (const [what, overlay] of mutants) {
    let caught = false;
    let why = 'the mutant could not be built: no file to point it at';
    if (overlay !== null) {
      try {
        caught = unlisted(found(q.withOverlay(overlay))).length > 0;
        why = caught ? '' : 'the rule passed on it';
      } catch (e) {
        why = `threw: ${e && e.message}`;
      }
    }
    rows.push([`${label}: mutant caught, ${what}`, caught, why]);
  }
  return rows;
}

/**
 * The row that shows a deliberate boundary of a check (its `stopAt`) is not
 * vacuous: without the boundary, a forbidden name IS reachable from the
 * entry, and the path by which each was first reached goes through the
 * boundary. Returns
 * [name, ok, detail]. `through(path)` says whether a path (a list of steps
 * 'rel:line name', from the entry) goes through the boundary (for example, a
 * call of signWith followed by a step inside WalletContext.tsx). The forbidden names reached without the boundary are
 * found again WITH it by the check's first row, so a path that avoids the
 * boundary fails there; this row says that the boundary is what keeps them out.
 * `exported` names the entry as reachCheckRows's does.
 */
export function boundaryRow(q, { label, rel, entry = null, within = null, exported = false, forbidden, boundary, through }) {
  const name = `${label}: the boundary ${boundary} is used (without it a forbidden name is reached, and only through it)`;
  try {
    const r = entry === null ? q.reachModule(rel) : q.reach(rel, entry, { within, exported });
    const hits = r.names.filter((n) => forbidden(n));
    const bad = hits.filter((n) => !through(r.pathTo(n) ?? []));
    return [name, hits.length > 0 && bad.length === 0,
      hits.length === 0 ? 'nothing forbidden is reached even without the boundary' : `reached not through ${boundary}: ${bad.map((n) => `${n} by ${r.pathTo(n).join(' -> ')}`).join('; ')}`];
  } catch (e) {
    return [name, false, `threw: ${e && e.message}`];
  }
}

/**
 * The reviewed list of places a check cannot follow, from
 * app/scripts/fixtures/blind-spots.json. Throws when the list is missing, so
 * a check can never run against no list by mistake.
 */
export function blindSpotList(id, file = join(APP_ROOT, 'scripts', 'fixtures', 'blind-spots.json')) {
  const all = JSON.parse(readFileSync(file, 'utf8'));
  if (!Object.hasOwn(all, id) || !Array.isArray(all[id])) throw new Error(`source-query: no list "${id}" in ${file}`);
  return all[id];
}

/** The query over the app's own sources (app/), shared by the suites that import it. */
export const appSource = createSourceQuery();

/**
 * A summary of the rows of styleLiterals or colourLiterals: { total,
 * byProperty, byContext }. byProperty maps each property ('(none)' for a
 * colour text that is no property's value) to { total, values }, `values`
 * being [shown, count] pairs, the most frequent first (ties by key); byContext
 * maps each context to its count.
 */
export function literalSummary(rows) {
  const byProperty = {};
  const byContext = {};
  for (const r of rows) {
    const prop = r.property ?? '(none)';
    byProperty[prop] ??= { total: 0, counts: new Map() };
    byProperty[prop].total += 1;
    byProperty[prop].counts.set(r.shown, (byProperty[prop].counts.get(r.shown) ?? 0) + 1);
    byContext[r.context] = (byContext[r.context] ?? 0) + 1;
  }
  const out = {};
  for (const prop of Object.keys(byProperty).sort()) {
    const values = [...byProperty[prop].counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    out[prop] = { total: byProperty[prop].total, values };
  }
  return { total: rows.length, byProperty: out, byContext };
}

/** A literalSummary as text, one line per property: `fontSize 448: 13 ×120, 12 ×80, …`. */
export function literalSummaryText(summary) {
  const lines = [`total ${summary.total} (${Object.entries(summary.byContext).sort().map(([c, n]) => `${c} ${n}`).join(', ')})`];
  for (const [prop, s] of Object.entries(summary.byProperty)) lines.push(`${prop} ${s.total}: ${s.values.map(([v, n]) => `${v} ×${n}`).join(', ')}`);
  return lines.join('\n');
}

/**
 * The rows of a count that may only go down, as [name, ok, detail]: one row
 * per key of `baseline` and of `counts` (the counts found now; a key missing
 * from either is 0). A row holds when the count equals the baseline. A count
 * above it fails (something was added); a count below it fails too, asking
 * for the baseline to be lowered to the new count, so that every fall is
 * recorded on purpose and the freed room cannot be taken again unseen.
 * `lower` says how to lower it (a command or a file to edit).
 */
export function countBaselineRows({ label, counts, baseline, lower }) {
  const keys = [...new Set([...Object.keys(baseline), ...Object.keys(counts)])].sort();
  return keys.map((k) => {
    const now = counts[k] ?? 0;
    const was = baseline[k] ?? 0;
    const why = now > was ? `rose from ${was} to ${now}: a literal was added (use a token instead)` : now < was ? `fell from ${was} to ${now}: lower the baseline to ${now} (${lower})` : '';
    return [`${label}: ${k} is ${was}, the baseline, and may only go down`, now === was, why];
  });
}
