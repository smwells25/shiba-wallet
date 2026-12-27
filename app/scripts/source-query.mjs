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
//   calls(fn) / callsInOrder(fn)    the calls inside a function, in the order they
//                                   appear in the text, plain (`signWith`) and member
//                                   (`importedKeyVault.read`) calls
//   reach(rel, name, opts)          every name a function can reach by calls (and, by
//                                   default, by passing a function on), following
//                                   functions of the same file and named, default and
//                                   namespace imports of relative files; with the path
//                                   by which each name was first reached
//   imports(rel)                    the import declarations of a file
//   jsxElements(rel, tag)           every JSX element of that tag, with its attributes
//                                   (name to normalized expression text), its spreads,
//                                   its line and the function it sits in
//   jsxElementsIn(dir, tag)         the same over every source file under a folder
//   jsxElementsWithin(el, tag)      the elements of a tag inside another element
//   parentElement(el)               the JSX element that contains another
//   scanTree(dir, visit)            every .ts and .tsx file under a folder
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
// arrives as a parameter or from a hook is a leaf. Package imports are never
// followed. A check that must hold through such a boundary names it.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** The app folder (the parent of app/scripts). */
export const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const SOURCE_FILE = /\.tsx?$/;
const DECLARATION_FILE = /\.d\.ts$/;
/** Calls whose first argument is the function itself (`useCallback(fn, deps)`, `memo(Component)`). */
const FUNCTION_WRAPPERS = new Set(['useCallback', 'memo', 'forwardRef']);
/** The extensions tried, in this order, for a relative import written without one. */
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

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
   * Returns { has(name), pathTo(name), names, functions, unresolved }:
   * pathTo gives the chain of call sites ('rel:line name') from the entry to
   * the first place `name` was reached (breadth first, so the shortest);
   * functions lists every function visited ('rel:line name'); unresolved
   * lists relative imports that name no file. Throws when the entry is not
   * found (see findFunction), so the answer can never be empty by mistake.
   */
  function reach(rel, name, { within = null, stopAt = [], followReferences = true } = {}) {
    const entry = findFunction(rel, name, { within });
    const stop = new Set(stopAt);
    const reached = new Map();
    const visitedFns = new Set();
    const functionsSeen = [];
    const unresolved = new Set();
    const queue = [{ def: entry, path: [`${entry.rel}:${entry.line} ${entry.name}`] }];

    const record = (names, path) => {
      for (const n of names) if (n && !reached.has(n)) reached.set(n, path);
    };
    const follow = (binding, path) => {
      if (binding.kind === 'functions') for (const def of binding.defs) queue.push({ def, path });
      else if (binding.kind === 'unresolved') unresolved.add(binding.module);
    };
    /** The name an import of `rel` gave `local` in its own module, when the import renamed it (`signWith as sw`). */
    const originalNames = (rel, local) => {
      const imp = imports(rel).find((i) => i.local === local && !i.typeOnly);
      return imp && imp.imported !== local && imp.imported !== '*' && imp.imported !== 'default' ? [imp.imported] : [];
    };

    while (queue.length > 0) {
      const { def, path } = queue.shift();
      const key = `${def.rel}@${def.node.pos}`;
      if (visitedFns.has(key)) continue;
      visitedFns.add(key);
      functionsSeen.push(`${def.rel}:${def.line} ${def.name}`);

      for (const c of calls(def)) {
        if (c.name === null) {
          record([c.callee], [...path, `${def.rel}:${c.line} ${c.callee}`]);
          continue;
        }
        const step = [...path, `${def.rel}:${c.line} ${c.name}`];
        const parts = c.name.split('.');
        if (parts.length === 1) {
          const b = resolveName(def.rel, c.name, c.node);
          const names = [c.name, ...originalNames(def.rel, c.name), ...b.kind === 'functions' ? b.defs.map((x) => x.name) : []];
          record(names, step);
          if (!names.some((n) => stop.has(n))) follow(b, step);
        } else if (parts.length === 2 && parts[0] !== 'this') {
          const base = resolveName(def.rel, parts[0], c.node);
          const qualified = [c.name, ...originalNames(def.rel, parts[0]).map((o) => `${o}.${parts[1]}`)];
          const member = memberOf(base, parts[1]);
          if (member.kind === 'functions') qualified.push(...member.defs.map((x) => x.name));
          if (base.kind === 'namespace') qualified.push(parts[1]);
          record(qualified, step);
          if (base.kind === 'unresolved') unresolved.add(base.module);
          if (!qualified.some((n) => stop.has(n))) follow(member, step);
        } else {
          record([c.name], step);
        }
      }

      if (followReferences) {
        for (const ref of references(def)) {
          const step = [...path, `${def.rel}:${ref.line} ${ref.name}`];
          const b = resolveName(def.rel, ref.name, ref.node);
          const names = [ref.name, ...originalNames(def.rel, ref.name)];
          record(names, step);
          if (b.kind === 'unresolved') unresolved.add(b.module);
          if (!names.some((n) => stop.has(n))) follow(b, step);
        }
      }
    }

    return {
      has: (n) => reached.has(n),
      pathTo: (n) => reached.get(n) ?? null,
      names: [...reached.keys()],
      functions: functionsSeen,
      unresolved: [...unresolved],
    };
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
   */
  function parentElement(record) {
    for (let p = record.element.parent; p; p = p.parent) {
      if (ts.isJsxElement(p)) return elementRecord(record.rel, p.openingElement);
    }
    return null;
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

  /** jsxElements over every source file under `dir`. */
  function jsxElementsIn(dir, tag) {
    return scanTree(dir).flatMap((r) => jsxElements(r, tag));
  }

  return {
    root,
    exists,
    text: textOf,
    parse,
    imports,
    resolveModule,
    findFunction,
    calls,
    callsInOrder,
    reach,
    jsxElements,
    jsxElementsIn,
    jsxElementsWithin,
    parentElement,
    scanTree,
    lineOf,
    normalized,
  };
}

/** The query over the app's own sources (app/), shared by the suites that import it. */
export const appSource = createSourceQuery();
