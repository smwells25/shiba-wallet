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
//   isScreenPart(name, rel)           whether a path is one of the screen's parts by
//                                     the rule above (for a check with its own file list)
//   partHolding(q, parts, text)       the one part whose text holds `text` (the route
//                                     file when none or several do), for a literal
//                                     mutant edit that follows code between parts
//   subScreens(q, name)               the screen's sub-screens: the routes App.tsx
//                                     registers whose component is written in a part
//                                     other than the route file
//   subScreensReached(q, name)        which sub-screens can be opened from the route
//                                     component, following navigate calls that name a
//                                     route, place by place
//   composedText(q, parts, { component, root, subScreens })
//                                     the parts' texts with the route component's root
//                                     element written out in the order it draws, and
//                                     so each sub-screen's returned element: each
//                                     child that is a section component of the parts
//                                     is followed by the JSX that section returns
//   readScreen(q, name, root)         composedText of one screen: its parts, the route
//                                     component <name>Screen and its root element, and
//                                     its sub-screens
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
//   gateBefore(q, call, gate)         whether a call runs only after a gate passed:
//                                     `const v = await gate(…); if (!v.ok) { …; return; }`
//                                     before it, on its path, in the function around it
//                                     itself (never in a function written inside it)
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

/**
 * The one part whose text holds `text`, for a literal mutant edit that must
 * follow the code it changes into whichever part it is written in. When no
 * part, or more than one, holds it, the route file (the first part) is
 * returned, so mutantTree reports the lost or uncertain anchor there.
 */
export function partHolding(q, parts, text) {
  const holders = parts.filter((rel) => q.exists(rel) && q.text(rel).includes(text));
  return holders.length === 1 ? holders[0] : parts[0];
}

/** Whether `rel` (a path from the app folder) is one of the screen `name`'s parts by the rule above, whether or not the file exists. */
export function isScreenPart(name, rel) {
  const folder = `${SCREENS_DIR}/${partsFolderName(name)}/`;
  return rel === `${SCREENS_DIR}/${name}Screen.tsx` || rel === `${SCREENS_DIR}/${name}Views.tsx` ||
    (rel.startsWith(folder) && /\.(ts|tsx)$/.test(rel) && !/\.d\.ts$/.test(rel));
}

/** The file that registers the app's routes, relative to the app folder. */
export const ROUTES_FILE = 'App.tsx';

/**
 * The sub-screens of the screen `name`: every route that ROUTES_FILE registers
 * as `<Stack.Screen name="…" component={C} … />` where C is imported from a
 * part of the screen other than its route file (a file under
 * src/screens/<name>/, or its views file). [{ route, component, rel }] in the
 * order the routes are registered: `component` is the function's name in
 * `rel` (the imported name, whatever the routes file calls it locally). A
 * screen with no such route, or a tree without the routes file, has none.
 */
export function subScreens(q, name) {
  if (!q.exists(ROUTES_FILE)) return [];
  const route = `${SCREENS_DIR}/${name}Screen.tsx`;
  const out = [];
  for (const e of q.jsxElements(ROUTES_FILE, 'Stack.Screen')) {
    const routeName = e.attributes.get('name');
    const component = e.attributes.get('component');
    if (!routeName || routeName.kind !== 'string' || !component || component.kind !== 'expression' || !/^[A-Za-z_$][\w$]*$/.test(component.text)) continue;
    const imported = q.imports(ROUTES_FILE).find((i) => i.local === component.text && !i.typeOnly);
    const rel = imported ? q.resolveModule(ROUTES_FILE, imported.module) : null;
    if (rel === null || rel === route || !isScreenPart(name, rel)) continue;
    out.push({ route: routeName.text, component: imported.imported, rel });
  }
  return out;
}

/** The route names a function opens: the first argument of each navigate or push call under it, when that argument is a string. */
function routesOpenedBy(q, fn) {
  const out = [];
  for (const callee of ['navigate', 'push']) {
    for (const c of callsUnder(q, fn, callee)) {
      const first = c.node.arguments[0];
      if (first && ts.isStringLiteralLike(first)) out.push(first.text);
    }
  }
  return out;
}

/**
 * Which sub-screens of the screen `name` can be opened from it: starting from
 * the route component <name>Screen, a sub-screen is reached when a reached
 * place (the route component or a reached sub-screen) opens its route with a
 * navigate or push call written inside that place's own function, its route
 * name a string. { reached, unreached }, each a list of route names in the
 * order subScreens gives them. A route opened only through a variable or a
 * table is not followed, so it is unreached.
 */
export function subScreensReached(q, name) {
  const parts = screenParts(q, name);
  const subs = subScreens(q, name);
  const reached = new Set();
  const queue = [functionIn(q, parts, `${name}Screen`).node];
  while (queue.length > 0) {
    const fn = queue.shift();
    for (const opened of routesOpenedBy(q, fn)) {
      const sub = subs.find((s) => s.route === opened);
      if (!sub || reached.has(sub.route)) continue;
      reached.add(sub.route);
      queue.push(functionIn(q, [sub.rel], sub.component).node);
    }
  }
  return { reached: subs.filter((s) => reached.has(s.route)).map((s) => s.route), unreached: subs.filter((s) => !reached.has(s.route)).map((s) => s.route) };
}

/** What a function returns at the end of its body: { node, text } with the text as JSX (the element as written, or `{expression}` for anything else); null when it has no such return. */
function returnedJsx(fn) {
  const sf = fn.getSourceFile();
  let e = null;
  if (fn.body && ts.isBlock(fn.body)) {
    const last = [...fn.body.statements].reverse().find((s) => ts.isReturnStatement(s));
    e = last && last.expression ? last.expression : null;
  } else if (fn.body) {
    e = fn.body;
  }
  while (e && ts.isParenthesizedExpression(e)) e = e.expression;
  if (!e) return null;
  const text = e.getText(sf);
  return { node: e, text: ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e) ? text : `{${text}}` };
}

/** What stands, in a composed reading, where a section's returned JSX was written: it is read where the screen draws it. */
export const DRAWN_IN_SCREEN = '/* drawn where the screen draws it */ null';

/**
 * The parts' text as one reading of the screen in the order it draws: the
 * route file, with the first `<root>` element of the function `component`
 * written out so that each of its direct child elements whose tag names a
 * function of the parts (a section component) is followed by the JSX that
 * function returns, then every other part. The returned JSX is taken out of
 * the function where it is written (DRAWN_IN_SCREEN stands there instead), so
 * each piece of the screen is in the reading once, and a section's JSX stands
 * where the screen draws it whichever file it is written in; the section's
 * element stays in the text too. A child drawn by a component from elsewhere,
 * or under a condition (`{c ? <X /> : null}`), is left as written.
 *
 * `subScreens` names further functions of the parts, each a screen of its own
 * that draws sections (subScreens() gives them for a screen): the element each
 * returns at the end of its body is written out the same way, in its own
 * file. A section drawn in more than one place has its JSX after each of its
 * elements and is taken out where it is written once. Throws when a function,
 * the root element or a sub-screen's returned element is not found.
 */
export function composedText(q, parts, { component, root, subScreens: subs = [] }) {
  const fn = functionIn(q, parts, component);
  let found = null;
  walk(fn.node, (n) => {
    if (found) return false;
    const opening = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    if (opening && opening.tagName.getText(n.getSourceFile()) === root) {
      found = n;
      return false;
    }
    return true;
  });
  if (!found) throw new Error(`screen-parts: no <${root}> element in ${component}`);
  const edits = new Map();
  const edit = (rel, start, end, text) => {
    if (!edits.has(rel)) edits.set(rel, []);
    const list = edits.get(rel);
    // A section drawn in two places is taken out where it is written once.
    if (start !== end && list.some((e) => e.start === start && e.end === end)) return;
    list.push({ start, end, text });
  };
  const writeOut = (host, element) => {
    if (!ts.isJsxElement(element) && !ts.isJsxFragment(element)) return;
    const sf = element.getSourceFile();
    for (const child of element.children) {
      const opening = ts.isJsxSelfClosingElement(child) ? child : ts.isJsxElement(child) ? child.openingElement : null;
      if (!opening) continue;
      const tag = opening.tagName.getText(sf);
      if (!/^[A-Z][A-Za-z0-9]*$/.test(tag)) continue;
      let def;
      try {
        def = functionIn(q, parts, tag);
      } catch (e) {
        if (/ not found in /.test(String(e && e.message))) continue;
        throw e;
      }
      const body = returnedJsx(def.node);
      if (body === null) continue;
      const defSf = body.node.getSourceFile();
      edit(def.rel, body.node.getStart(defSf), body.node.end, DRAWN_IN_SCREEN);
      edit(host, child.end, child.end, body.text);
    }
  };
  writeOut(fn.rel, found);
  for (const name of subs) {
    const sub = functionIn(q, parts, name);
    const body = returnedJsx(sub.node);
    if (body === null || !(ts.isJsxElement(body.node) || ts.isJsxFragment(body.node) || ts.isJsxSelfClosingElement(body.node))) {
      throw new Error(`screen-parts: the sub-screen ${name} returns no element at the end of its body`);
    }
    writeOut(sub.rel, body.node);
  }
  const textOf = (rel) => {
    let text = q.text(rel);
    const list = [...(edits.get(rel) ?? [])].sort((a, b) => b.start - a.start || b.end - a.end);
    for (const e of list) text = text.slice(0, e.start) + e.text + text.slice(e.end);
    return text;
  };
  return [textOf(fn.rel), ...parts.filter((rel) => rel !== fn.rel).map(textOf)].join('\n\n');
}

/** composedText of the screen `name`: its parts, the route component `<name>Screen` and its root element `root` ('ScrollView'), and each of its sub-screens (subScreens). */
export function readScreen(q, name, root) {
  return composedText(q, screenParts(q, name), { component: `${name}Screen`, root, subScreens: subScreens(q, name).map((s) => s.component) });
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

/** The nearest function around a node (a declaration, an expression, an arrow, a method), or undefined. */
function functionAround(node) {
  let fn = node.parent;
  while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
  return fn;
}

/**
 * Whether the call `call` (a node, or an entry of callSites) runs only after a
 * gate such as the device check passed. The gate is the last call of `gate`
 * (matched as in callSites) before `call` in the nearest function around it
 * (a call of `gate` in a function written inside that function does not
 * count: its refusal would leave only the inner function), and it must be
 * written as `const v = await gate(…);` followed directly, in
 * the same block, by `if (!v.ok) …` whose branch ends by leaving the function
 * (its last statement a return or a throw). The statement that holds the gate
 * on the call's path (the gate's own statement, or an if or other statement
 * around it, in a block that also holds the call) must stand before the
 * statement that holds the call. Returns { problems (empty when every rule
 * holds), gate (the gate's call node, or null), args (its arguments,
 * normalized), refusal (the `if (!v.ok)` statement, or null), holder (the
 * statement on the call's path that holds the gate, or null) }.
 */
export function gateBefore(q, call, gate) {
  const node = nodeOf(call);
  const out = { problems: [], gate: null, args: [], refusal: null, holder: null };
  const fn = functionAround(node);
  if (!fn) {
    out.problems.push('the call is not inside a function');
    return out;
  }
  const before = callsUnder(q, fn, gate).filter((c) => c.node.end <= node.getStart());
  // A gate written in a function inside the call's function gates nothing here: its refusal leaves only that inner
  // function, and nobody need wait for it.
  const own = before.filter((c) => functionAround(c.node) === fn);
  const last = own.at(-1);
  if (!last) {
    out.problems.push(before.length > 0
      ? `no call of ${gate} before the call in the function around it (${before.length} in a function inside it, which gates nothing here)`
      : `no call of ${gate} before the call in the function around it`);
    return out;
  }
  out.gate = last.node;
  out.args = last.args;
  let up = last.node.parent;
  if (!up || !ts.isAwaitExpression(up)) {
    out.problems.push(`the ${gate} call is not awaited`);
    return out;
  }
  const decl = up.parent;
  if (!decl || !ts.isVariableDeclaration(decl) || decl.initializer !== up || !ts.isIdentifier(decl.name)) {
    out.problems.push(`the ${gate} result is not kept in a variable`);
    return out;
  }
  const v = decl.name.text;
  const statement = decl.parent && decl.parent.parent;
  const block = statement && statement.parent;
  if (!statement || !ts.isVariableStatement(statement) || !block || !ts.isBlock(block)) {
    out.problems.push(`the ${gate} result is not declared by a statement of a block`);
    return out;
  }
  const next = block.statements[block.statements.indexOf(statement) + 1];
  if (!next || !ts.isIfStatement(next) || q.normalized(next.expression) !== `!${v}.ok`) {
    out.problems.push(`the statement after the ${gate} call is not if (!${v}.ok)`);
    return out;
  }
  out.refusal = next;
  const branch = next.thenStatement;
  const exit = ts.isBlock(branch) ? branch.statements.at(-1) : branch;
  if (!exit || !(ts.isReturnStatement(exit) || ts.isThrowStatement(exit))) out.problems.push(`if (!${v}.ok) does not leave the function`);
  if (node.getStart() >= next.getStart() && node.end <= next.end) out.problems.push(`the call is inside if (!${v}.ok)`);
  // The block on both paths: walk up from the gate's statement until a block that also holds the call.
  let holder = statement;
  while (holder.parent && !(ts.isBlock(holder.parent) && holder.parent.getStart() <= node.getStart() && node.end <= holder.parent.end)) {
    holder = holder.parent;
    if (holder === fn) break;
  }
  if (holder === fn || !holder.parent || !ts.isBlock(holder.parent)) {
    out.problems.push('the gate and the call share no block');
    return out;
  }
  out.holder = holder;
  if (holder.getStart() <= node.getStart() && node.end <= holder.end) out.problems.push(`the call is inside the statement that holds the ${gate} call`);
  else if (holder.end > node.getStart()) out.problems.push(`the ${gate} call does not stand before the call`);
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
