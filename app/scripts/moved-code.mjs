// A helper for the check suites (not a suite): the questions a check asks
// when code moves from one file to another and nothing is meant to change.
// Node cannot load a .tsx file, so these read the syntax tree through a
// query of source-query.mjs (`q`: createSourceQuery or appSource).
//
//   styleSheetLiteral(q, rel, name)   the plain value of `const name =
//                                     StyleSheet.create({ ... })` in `rel`
//   declarationText(q, rel, name)     the normalized text of the top-level
//                                     declaration of `name` (comments, line
//                                     breaks and spacing are the printer's)
//   exportedNames(q, rel)             the names a file exports, sorted
//   exportOrigin(q, rel, name)        the declaration that `rel` exports as
//                                     `name`, following re-exports and
//                                     imports that are exported again
//   importTargets(q, rel)             what each name a file imports is: the
//                                     file (or package) and the exported name
//
// styleSheetLiteral: numbers, strings, booleans, arrays and nested objects
// become their values, and a negative number its value. A name defined by a
// `const` at the top of the same file is replaced by the value of its
// initializer, so `fontFamily: mono` compares the expression that `mono`
// stands for, wherever it is defined. Anything else (`StyleSheet.hairlineWidth`,
// a call such as `Platform.select(...)`) becomes `{ expr: '<normalized
// source text>' }`, so two stylesheets compare equal only when such an
// expression is written the same. A spread, a computed key or a method in
// the literal is refused with an error, since its value cannot be read
// exactly.
//
// Its checks are in check-ui-home.mjs.

import ts from 'typescript';

function strip(node) {
  let n = node;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertionExpression(n)) n = n.expression;
  return n;
}

const hasExportModifier = (st) => Boolean(ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));

/** The names a top-level statement declares: [{ name, kind }]. */
function declaredNames(st) {
  if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) return [{ name: st.name.text, kind: ts.isClassDeclaration(st) ? 'class' : 'function' }];
  if (ts.isInterfaceDeclaration(st)) return [{ name: st.name.text, kind: 'interface' }];
  if (ts.isTypeAliasDeclaration(st)) return [{ name: st.name.text, kind: 'type' }];
  if (ts.isVariableStatement(st)) return st.declarationList.declarations.filter((d) => ts.isIdentifier(d.name)).map((d) => ({ name: d.name.text, kind: 'variable' }));
  return [];
}

/** The top-level statements of `rel` that declare `name` (a function may have overloads). */
function declarationsOf(q, rel, name) {
  return q.parse(rel).statements.filter((st) => declaredNames(st).some((d) => d.name === name));
}

// ---------------------------------------------------------------------------
// Stylesheets
// ---------------------------------------------------------------------------

/** The top-level `const` declarations of a file, by name. */
function topLevelConsts(sf) {
  const out = new Map();
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st) || (st.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    for (const d of st.declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.initializer) out.set(d.name.text, d.initializer);
    }
  }
  return out;
}

function isStyleSheetCreate(node) {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'StyleSheet' &&
    node.expression.name.text === 'create' && node.arguments.length === 1 && ts.isObjectLiteralExpression(node.arguments[0]);
}

function keyOf(name, rel) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  throw new Error(`moved-code: a computed key in ${rel} cannot be read exactly`);
}

function valueOf(q, rel, node, consts, seen) {
  const n = strip(node);
  if (ts.isNumericLiteral(n)) return Number(n.text);
  if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(n.operand)) return -Number(n.operand.text);
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (n.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (n.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isArrayLiteralExpression(n)) return n.elements.map((e) => valueOf(q, rel, e, consts, seen));
  if (ts.isObjectLiteralExpression(n)) {
    const out = {};
    for (const p of n.properties) {
      if (ts.isPropertyAssignment(p)) out[keyOf(p.name, rel)] = valueOf(q, rel, p.initializer, consts, seen);
      else if (ts.isShorthandPropertyAssignment(p)) out[p.name.text] = valueOf(q, rel, p.name, consts, seen);
      else throw new Error(`moved-code: a spread or method in a stylesheet of ${rel} cannot be read exactly`);
    }
    return out;
  }
  if (ts.isIdentifier(n) && consts.has(n.text) && !seen.has(n.text)) {
    return valueOf(q, rel, consts.get(n.text), consts, new Set([...seen, n.text]));
  }
  return { expr: q.normalized(n) };
}

/**
 * The value of the stylesheet `name` in `rel`: the object literal handed to
 * `StyleSheet.create` by `const name = StyleSheet.create({ ... })` at any
 * depth of the file. Throws when there is no such declaration or more than
 * one, so a check never compares against nothing.
 */
export function styleSheetLiteral(q, rel, name) {
  const sf = q.parse(rel);
  const consts = topLevelConsts(sf);
  const found = [];
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer && isStyleSheetCreate(strip(node.initializer))) {
      found.push(strip(node.initializer).arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (found.length === 0) throw new Error(`moved-code: no stylesheet ${name} = StyleSheet.create({...}) in ${rel}`);
  if (found.length > 1) throw new Error(`moved-code: ${found.length} stylesheets named ${name} in ${rel}`);
  return valueOf(q, rel, found[0], consts, new Set([name]));
}

// ---------------------------------------------------------------------------
// Declarations and exports
// ---------------------------------------------------------------------------

/**
 * The normalized text of the top-level declaration of `name` in `rel`, its
 * `export` keyword included; overloads are joined by a line break. Throws
 * when the file declares no such name at the top level.
 */
export function declarationText(q, rel, name) {
  const found = declarationsOf(q, rel, name);
  if (found.length === 0) throw new Error(`moved-code: ${name} is not declared at the top level of ${rel}`);
  return found.map((st) => q.normalized(st)).join('\n');
}

/**
 * The names `rel` exports, sorted: its exported declarations and the names
 * of its `export { ... }` clauses. `export *` adds no name here.
 */
export function exportedNames(q, rel) {
  const out = new Set();
  for (const st of q.parse(rel).statements) {
    if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) out.add(el.name.text);
    } else if (hasExportModifier(st)) {
      for (const d of declaredNames(st)) out.add(d.name);
    }
  }
  return [...out].sort();
}

/**
 * Where the export `name` of `rel` is declared: { rel, line, kind } of the
 * top-level declaration, after following `export { name } from '...'`,
 * `export { local as name }`, and an imported name exported again
 * (`import { x } from '...'; export { x };`). Two paths export the same
 * binding when their origins are equal. Returns null when `rel` does not
 * export `name`, and { rel: null, module, imported } for a name that comes
 * from a package. `export *` is not followed (null), so a check that relies
 * on it fails instead of passing.
 */
export function exportOrigin(q, rel, name, seen = new Set()) {
  const key = `${rel}|${name}`;
  if (seen.has(key)) return null;
  seen.add(key);
  const sf = q.parse(rel);
  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) {
        if (el.name.text !== name) continue;
        const local = (el.propertyName ?? el.name).text;
        if (st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier)) return originOfImport(q, rel, st.moduleSpecifier.text, local, seen);
        return localOrigin(q, rel, local, seen);
      }
    } else if (hasExportModifier(st) && declaredNames(st).some((d) => d.name === name)) {
      return localOrigin(q, rel, name, seen);
    }
  }
  return null;
}

function originOfImport(q, fromRel, spec, imported, seen) {
  if (!spec.startsWith('.')) return { rel: null, module: spec, imported };
  const target = q.resolveModule(fromRel, spec);
  if (target === null) return null;
  return exportOrigin(q, target, imported, seen);
}

/** The origin of a name visible at the top level of `rel`: its own declaration, or what it imports. */
function localOrigin(q, rel, name, seen) {
  const own = declarationsOf(q, rel, name);
  if (own.length > 0) {
    const kind = declaredNames(own[0]).find((d) => d.name === name).kind;
    return { rel, line: q.lineOf(own[0]), kind };
  }
  const imp = q.imports(rel).find((i) => i.local === name);
  if (imp && imp.imported !== '*' && imp.imported !== 'default') return originOfImport(q, rel, imp.module, imp.imported, seen);
  return null;
}

/**
 * What each name `rel` imports is: a Map from the local name to
 * '<resolved file or package>#<exported name>', so two files can be compared
 * for importing the same things even when their relative paths differ.
 * Whether an import is type-only is left out: it changes nothing at run time.
 */
export function importTargets(q, rel) {
  const out = new Map();
  for (const i of q.imports(rel)) {
    const where = i.module.startsWith('.') ? (q.resolveModule(rel, i.module) ?? `unresolved:${i.module}`) : i.module;
    out.set(i.local, `${where}#${i.imported}`);
  }
  return out;
}
