// A helper for the check suites (not a suite): the files that make up one
// screen, and questions about what a screen does asked over all of them at
// once, so that a check keeps holding when the screen is split up.
//
// A screen that is rebuilt is usually split: the route component stays at
// src/screens/<Name>Screen.tsx (navigation imports it by that name), and its
// flow, hooks and views move into files of their own. This helper counts as
// the screen's PARTS:
//
//   - the route file,                 src/screens/<Name>Screen.tsx (must exist)
//   - its views file, when present,   src/screens/<Name>Views.tsx (the form
//                                     four screens already use)
//   - every .ts and .tsx file under   src/screens/<name>/ (the name with its
//                                     first letter in lower case: send, home)
//
// A part placed anywhere else is not seen, so a rebuild that puts the screen's
// code elsewhere has to extend this rule (one place), and the checks that use
// it fail until it does: a part that cannot be found makes a check fail, it
// never makes it pass.
//
//   screenParts(q, name)              the parts of one screen, route file first
//   partsText(q, parts)               the parts' texts, joined (for a plain search)
//   callSites(q, parts, callee)       every call of `callee` in the parts, with its
//                                     normalized text, its arguments, the file, the
//                                     line and the nearest named function around it
//   callsUnder(q, target, callee)     the same under one function or syntax node
//   functionIn(q, parts, name)        the one function of that name in the parts
//                                     (findFunction in each part); throws when it is
//                                     in none of them or defined more than once
//   elementsIn(q, parts, tag)         every JSX element of a tag in the parts
//   declarationsIn(q, parts, name)    every variable declared under that name (or
//                                     destructuring pattern, written normalized:
//                                     '[a, setA]'), with its normalized initializer
//   branchesIn(q, target, condition)  every if statement under a function or node
//                                     whose normalized condition is `condition`
//   guardsOf(q, node)                 the conditions a node sits under, innermost
//                                     first: if statements, ?: and && / || in JSX
//   catchAround(node)                 the catch block of the nearest try statement
//                                     whose try block holds the node, or null
//   firstCallIndex(q, fn, callee)     where the first call of `callee` stands among
//                                     fn's calls in text order (-1 when there is none)
//   inOrder(q, fn, callees)           true when each callee is called in fn and the
//                                     first calls come in the given order
//   mutantTree(q, edits)              a query over the same tree with the edits made
//                                     (for a check's mutant): { tree } when every edit
//                                     could be made, { reason } in plain words when one
//                                     could not; it never throws for a lost anchor
//   removed                           the `to` of a node edit that removes the node
//   mutantCaught(q, edits, isCaught)  [condition, detail] for check(name, ...): true
//                                     when the mutant was built and isCaught(tree)
//                                     says it was caught; a lost anchor, or a throw
//                                     inside isCaught, is a failed check with the reason
//
// An edit is either a LITERAL edit, [rel, from, to] (or [rel, from, to, 'all']
// to change every occurrence), or a NODE edit, { node, to, what }: the node's
// own text is replaced by `to` (a string, or a function of the node's text
// and the node), so a mutant derived from a node the check located follows
// the screen through a rewrite. `what` names what the check looked for, for the reason
// given when the node is missing.
//
// `q` is a query made by source-query.mjs (createSourceQuery or appSource).
// Nothing here reads a file itself; every answer comes through `q`, so a check
// can be run against an in-memory tree or an overlay.

import ts from 'typescript';

/** The folder that holds the route screens, relative to the app folder. */
export const SCREENS_DIR = 'src/screens';

/** The name with its first letter in lower case: the folder that holds a screen's split-out parts. */
function partsFolderName(name) {
  return name.charAt(0).toLowerCase() + name.slice(1);
}

/**
 * The files that make up the screen `name` ('Send' for src/screens/SendScreen.tsx):
 * the route file, src/screens/<Name>Views.tsx when it exists, and every source
 * file under src/screens/<name>/. Throws when the route file does not exist.
 */
export function screenParts(q, name) {
  if (typeof name !== 'string' || !/^[A-Z][A-Za-z0-9]*$/.test(name)) throw new Error(`screen-parts: not a screen name: ${name}`);
  const route = `${SCREENS_DIR}/${name}Screen.tsx`;
  if (!q.exists(route)) throw new Error(`screen-parts: no route file ${route}`);
  const parts = [route];
  const views = `${SCREENS_DIR}/${name}Views.tsx`;
  if (q.exists(views)) parts.push(views);
  for (const rel of q.scanTree(`${SCREENS_DIR}/${partsFolderName(name)}`)) if (!parts.includes(rel)) parts.push(rel);
  return parts;
}

/** The texts of the parts, joined by a blank line, for a check that searches the whole screen as text. */
export function partsText(q, parts) {
  return parts.map((rel) => q.text(rel)).join('\n\n');
}

/** The name of the nearest NAMED function around `node`: a declaration, a const (also through useCallback), a method or a property. */
function enclosingName(node) {
  for (let p = node.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return p.name.getText(p.getSourceFile());
    if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
      let up = p.parent;
      while (up && (ts.isCallExpression(up) || ts.isParenthesizedExpression(up) || ts.isAsExpression(up))) up = up.parent;
      if (up && ts.isVariableDeclaration(up) && ts.isIdentifier(up.name)) return up.name.text;
      if (up && ts.isPropertyAssignment(up)) return up.name.getText(up.getSourceFile());
    }
  }
  return null;
}

/**
 * Every call of `callee` in the parts, in file order then text order. A plain
 * name ('requireLocalAuth') matches the last part of the callee, so a member
 * call (`auth.requireLocalAuth()`) matches it too; a dotted name
 * ('importedKeyVault.read') must match the whole callee. Each entry: { rel,
 * line, name, text (the call, normalized: spacing and line breaks do not
 * matter), args (each argument normalized), within (the nearest named
 * function around the call, or null), node }.
 */
export function callSites(q, parts, callee) {
  return parts.flatMap((rel) => callsUnder(q, q.parse(rel), callee).map((c) => ({ rel, ...c })));
}

/** The calls of `callee` (matched as in callSites) under a function found by functionIn or findFunction, or under any node; the same entries as callSites without `rel`. */
export function callsUnder(q, target, callee) {
  const dotted = callee.includes('.');
  const out = [];
  for (const c of q.calls(target)) {
    if (dotted ? c.name !== callee : c.callee !== callee) continue;
    const args = c.node.arguments ? [...c.node.arguments].map((a) => q.normalized(a)) : [];
    out.push({ line: c.line, name: c.name, text: q.normalized(c.node), args, within: enclosingName(c.node), node: c.node });
  }
  return out;
}

/**
 * The one function named `name` in the parts (findFunction in each part, with
 * `within` passed on). Throws when no part defines it, and when it is defined
 * in more than one part or more than once in one part.
 */
export function functionIn(q, parts, name, { within = null } = {}) {
  const found = [];
  for (const rel of parts) {
    try {
      found.push(q.findFunction(rel, name, { within }));
    } catch (e) {
      if (!/ not found in /.test(String(e && e.message))) throw e;
    }
  }
  if (found.length === 0) throw new Error(`screen-parts: function ${name} not found in ${parts.join(', ')}`);
  if (found.length > 1) throw new Error(`screen-parts: function ${name} is defined in ${found.map((d) => `${d.rel}:${d.line}`).join(' and ')}`);
  return found[0];
}

/** Every JSX element `<tag …>` in the parts (jsxElements of each part, in order). */
export function elementsIn(q, parts, tag) {
  return parts.flatMap((rel) => q.jsxElements(rel, tag));
}

/** A found function (with .node) or a syntax node, as a node. */
function nodeOf(target) {
  if (target && target.node && typeof target.node.kind === 'number') return target.node;
  if (target && typeof target.kind === 'number') return target;
  throw new Error('screen-parts: expected a function found by functionIn or findFunction, or a syntax node');
}

function walk(node, visit) {
  if (visit(node) === false) return;
  ts.forEachChild(node, (child) => walk(child, visit));
}

/**
 * Every variable declared in the parts whose name, normalized, is `name`: an
 * identifier ('signChainId') or a destructuring pattern ('[feeInUsdc,
 * setFeeInUsdc]'). Each entry: { rel, line, name, init (the normalized
 * initializer, or null), node (the declaration) }.
 */
export function declarationsIn(q, parts, name) {
  const out = [];
  for (const rel of parts) {
    walk(q.parse(rel), (n) => {
      if (ts.isVariableDeclaration(n) && q.normalized(n.name) === name) {
        out.push({ rel, line: q.lineOf(n), name, init: n.initializer ? q.normalized(n.initializer) : null, node: n });
      }
      return true;
    });
  }
  return out;
}

/** Every if statement under `target` whose condition, normalized, is `condition`: [{ node, then, else (or null) }]. */
export function branchesIn(q, target, condition) {
  const out = [];
  walk(nodeOf(target), (n) => {
    if (ts.isIfStatement(n) && q.normalized(n.expression) === condition) out.push({ node: n, then: n.thenStatement, else: n.elseStatement ?? null });
    return true;
  });
  return out;
}

/**
 * The conditions `node` sits under, innermost first, up to the top of its
 * file: { condition (normalized), branch: 'then' | 'else' }. An if statement
 * and `c ? a : b` give 'then' for the first branch and 'else' for the second;
 * `c && x` gives c with 'then' for x, and `c || x` gives c with 'else'.
 */
export function guardsOf(q, node) {
  const out = [];
  let child = nodeOf(node);
  for (let p = child.parent; p; child = p, p = p.parent) {
    if (ts.isIfStatement(p) && child !== p.expression) {
      out.push({ condition: q.normalized(p.expression), branch: child === p.thenStatement ? 'then' : 'else' });
    } else if (ts.isConditionalExpression(p) && child !== p.condition) {
      out.push({ condition: q.normalized(p.condition), branch: child === p.whenTrue ? 'then' : 'else' });
    } else if (ts.isBinaryExpression(p) && child === p.right) {
      const op = p.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) out.push({ condition: q.normalized(p.left), branch: 'then' });
      else if (op === ts.SyntaxKind.BarBarToken) out.push({ condition: q.normalized(p.left), branch: 'else' });
    }
  }
  return out;
}

/** The catch block of the nearest try statement whose try block contains `node`, or null. */
export function catchAround(node) {
  let child = nodeOf(node);
  for (let p = child.parent; p; child = p, p = p.parent) {
    if (ts.isTryStatement(p) && child === p.tryBlock) return p.catchClause ? p.catchClause.block : null;
  }
  return null;
}

/** The position of the first call of `callee` (matched as in callSites) among the calls of `fn` in text order, or -1. */
export function firstCallIndex(q, fn, callee) {
  const dotted = callee.includes('.');
  return q.calls(fn).findIndex((c) => (dotted ? c.name === callee : c.callee === callee));
}

/** True when every callee is called in `fn` and their first calls come in the order given. */
export function inOrder(q, fn, callees) {
  const at = callees.map((c) => firstCallIndex(q, fn, c));
  return at.every((i) => i >= 0) && at.every((i, k) => k === 0 || at[k - 1] < i);
}

/** The words every lost-anchor reason ends with: what the reader should do about it. */
const REANCHOR = 're-anchor the mutant, the check above is what protects';

/** The node's own text span in its file: [start, end]. */
function spanOf(node) {
  return [node.getStart(node.getSourceFile()), node.end];
}

/**
 * The `to` of a node edit that removes the node: nothing for a statement or a
 * JSX child, `null` where the node is an expression (a branch of `c ? a : b`,
 * the right side of `c && x`, an argument), so the mutant still parses.
 */
export function removed(text, node) {
  const p = node.parent;
  if (ts.isStatement(node) || (p && (ts.isJsxElement(p) || ts.isJsxFragment(p)))) return '';
  return 'null';
}

/**
 * A query over the same tree with `edits` made, for a check's mutant: { tree }
 * when every edit could be made, otherwise { reason }, a sentence for the
 * report. Every edit is placed on the file's CURRENT text first and then all
 * are made at once, so several edits to one file do not disturb each other's
 * places; edits that overlap, edits that change nothing and edits that leave a
 * file that no longer parses give a reason instead of a mutant.
 *
 *   [rel, from, to]          `from` must occur exactly once in rel
 *   [rel, from, to, 'all']   every occurrence of `from` (at least one)
 *   { node, to, what }       the node's own text (from its first token to its
 *                            end) is replaced by `to`, a string or a function
 *                            (text, node) => string (`removed` is one); `node`
 *                            is a syntax node, an array of them (each is
 *                            replaced), or a function of `q` that returns
 *                            either, so that locating it happens here and a
 *                            throw becomes the reason; null, undefined or an
 *                            empty array means the check located nothing, and
 *                            `what` says what it looked for
 */
export function mutantTree(q, edits) {
  if (!Array.isArray(edits) || edits.length === 0) return { reason: 'mutant could not be built: it names no edit' };
  const byFile = new Map();
  const place = (rel, start, end, to) => {
    if (!byFile.has(rel)) byFile.set(rel, []);
    byFile.get(rel).push({ start, end, to });
  };
  for (const edit of edits) {
    if (Array.isArray(edit)) {
      const [rel, from, to, mode] = edit;
      if (!q.exists(rel)) return { reason: `mutant could not be built: the file ${rel} no longer exists; ${REANCHOR}` };
      const text = q.text(rel);
      const at = [];
      for (let i = text.indexOf(from); i >= 0 && from.length > 0; i = text.indexOf(from, i + from.length)) at.push(i);
      if (at.length === 0) return { reason: `mutant could not be built: its anchor text is no longer in ${rel}; ${REANCHOR} (anchor: ${JSON.stringify(from.slice(0, 80))})` };
      if (mode !== 'all' && at.length > 1) return { reason: `mutant could not be built: its anchor text occurs ${at.length} times in ${rel}, so the place is not certain; lengthen the anchor (anchor: ${JSON.stringify(from.slice(0, 80))})` };
      for (const i of at) place(rel, i, i + from.length, to);
    } else if (edit && typeof edit === 'object') {
      const { to, what = 'the node it mutates' } = edit;
      let found = edit.node;
      if (typeof found === 'function') {
        try {
          found = found(q);
        } catch (e) {
          return { reason: `mutant could not be built: the check no longer finds ${what} (${e && e.message}); ${REANCHOR}` };
        }
      }
      const nodes = (Array.isArray(found) ? found : [found]).filter((n) => n !== null && n !== undefined);
      if (nodes.length === 0) return { reason: `mutant could not be built: the check no longer finds ${what}; ${REANCHOR}` };
      for (const node of nodes) {
        if (typeof node.kind !== 'number') return { reason: `mutant could not be built: what was located for ${what} is not a syntax node` };
        const sf = node.getSourceFile();
        const rel = sf.fileName;
        if (!q.exists(rel) || q.text(rel) !== sf.text) return { reason: `mutant could not be built: ${what} was located in a text of ${rel} that is not the one this tree holds; locate it in the same tree` };
        const [start, end] = spanOf(node);
        const old = sf.text.slice(start, end);
        place(rel, start, end, typeof to === 'function' ? to(old, node) : to);
      }
    } else {
      return { reason: 'mutant could not be built: an edit is neither [rel, from, to] nor { node, to }' };
    }
  }
  const overlay = {};
  for (const [rel, list] of byFile) {
    list.sort((a, b) => a.start - b.start);
    for (let k = 1; k < list.length; k++) {
      if (list[k].start < list[k - 1].end) return { reason: `mutant could not be built: two of its edits overlap in ${rel}` };
    }
    let text = q.text(rel);
    for (const e of [...list].reverse()) text = text.slice(0, e.start) + e.to + text.slice(e.end);
    if (text === q.text(rel)) return { reason: `mutant could not be built: its edits leave ${rel} unchanged` };
    overlay[rel] = text;
  }
  const tree = q.withOverlay(overlay);
  // A mutant that no longer parses would be "caught" for the wrong reason: refuse it.
  for (const rel of Object.keys(overlay)) {
    const errors = syntaxErrors(tree.parse(rel));
    if (errors !== null && errors.length > syntaxErrors(q.parse(rel)).length) {
      return { reason: `mutant could not be built: its edits leave ${rel} with a syntax error (${errors[0]}); fix the mutant` };
    }
  }
  return { tree };
}

/** The parser's own messages for a parsed file (TypeScript keeps them on the source file), or null when it keeps none. */
function syntaxErrors(sf) {
  const list = sf.parseDiagnostics;
  if (!Array.isArray(list)) return null;
  return list.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '));
}

/**
 * [condition, detail] for check(name, ...mutantCaught(q, edits, isCaught)):
 * the condition is true only when the mutant was built (mutantTree) and
 * isCaught(tree) returned true. A mutant that could not be built, or an
 * isCaught that throws, gives false with the reason as the detail, so the
 * suite reports one failed check and goes on.
 */
export function mutantCaught(q, edits, isCaught) {
  const built = mutantTree(q, edits);
  if (built.reason) return [false, built.reason];
  try {
    const caught = isCaught(built.tree) === true;
    return [caught, caught ? '' : 'the mutant was built and the check above did not catch it'];
  } catch (e) {
    return [false, `the check threw on the mutant: ${e && e.message}`];
  }
}
