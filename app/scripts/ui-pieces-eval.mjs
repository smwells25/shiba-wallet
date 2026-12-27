// A helper for check-ui-pieces.mjs and check-ui-fields.mjs (not a suite):
// evaluating a component, one JSX element or a run of sibling elements of the
// app's source under Node, and drawing what it renders as plain data.
//
// Node cannot render a React Native screen, and a screen file cannot be
// loaded under Node as a whole (it imports React Native, Expo and the key
// vault). What a label-and-value row, a network badge or a consent switch
// draws depends only on a few things: the component's own code, the
// stylesheet entries it names, the type scale, the string table and the
// speech helpers of src/a11y.ts. So this helper takes, from a file of the
// tree, only the code a component (or one element) needs:
//
//   - the top-level declarations of the same file that it names, and the ones
//     those name in turn (a local `Row`, `styles = StyleSheet.create(...)`,
//     `mono = Platform.select(...)`);
//   - for each name it imports, a provider: the real string table
//     (src/i18n/index.ts), the real type scale (src/theme-tokens.ts), the real
//     speech helpers (src/a11y.ts) and switch colours (src/ui/switch-colors.ts);
//     stand-ins for React Native's elements (named View, Text, Switch, ...),
//     for StyleSheet (create returns its argument; the hairline width is the
//     text 'StyleSheet.hairlineWidth'), for Platform (select returns a text
//     naming its argument), for the <T> element (drawn as the text it renders:
//     its one string child in the active language), for useI18n (the string
//     table's own functions) and for useTheme (a theme whose every colour is
//     the text 'theme.<name>'); and, for a name imported from another file of
//     the app, the same taking of code from that file (also through its
//     re-exports). An import this helper has no provider for is an error,
//     never a guess;
//   - names that are neither declared at the top of the file nor imported
//     (the state of the screen around an element: `overrideSimulation`,
//     `evmChain`, `theme`) come from an environment the caller gives. A name
//     a function inside the element declares (a handler's parameter `t`)
//     hides only the reads inside that function, so `t('…')` beside the
//     handler is still the imported `t`.
//
// `fragment` draws sibling elements together (a field's label and its input),
// with chosen local consts of the function around them evaluated first, a
// local whose value throws taking the environment's fallback instead.
// `symbolic(path)` is a value that stands for an unknown name of the
// environment: printed as its path, extended by a property or a call.
//
// That code is compiled with the app's TypeScript into a module of its own
// in a scratch folder and loaded. Drawing an element (`draw`) calls every
// component of the app it meets, as React would, until only stand-ins are
// left, and gives a plain tree: { el, props, children }, with each style
// flattened as React Native flattens it (arrays in order, later keys winning,
// false, null and undefined left out) and its keys sorted, a function given
// as a prop named by the name the environment gave it, and a prop whose value
// is undefined left out (React Native treats it as absent).
//
// It counts the calls of useI18n (`hookCalls`), so that a check can see
// which code asks to be drawn again when the language changes.
//
// What `draw` cannot show: pixels, the native side, or a React hook other
// than useI18n and useTheme (a component that calls useState is refused by
// React outside a render).
//
// A component that keeps state and calls React's hooks (a provider) is drawn
// with `createHookStandIns` instead (the last section of this file): React's
// hooks are replaced by stand-ins that take each piece of state from a state
// the caller gives, by the name it is declared under (`hookNamesTransformer`
// writes that name into each hook call of the code taken), and that hand out
// every function made with useCallback as a recorder; `drawKeyed` then draws
// the element tree with its keys and its empty slots, and calls every
// function given as a prop with stand-in arguments to record what it calls.

import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { APP_ROOT, BUILT_IN_GLOBALS } from './source-query.mjs';

const json = (v) => JSON.stringify(v);
const appRequire = createRequire(join(APP_ROOT, 'package.json'));
const JSX_RUNTIME = pathToFileURL(appRequire.resolve('react/jsx-runtime')).href;
const React = appRequire('react');

// ---------------------------------------------------------------------------
// Stand-ins and providers
// ---------------------------------------------------------------------------

const STAND_INS = new Map();
/** A stand-in element: a function React accepts as a component, known by its name. */
export function standIn(name) {
  const fn = function StandIn() {
    return null;
  };
  Object.defineProperty(fn, 'name', { value: name });
  STAND_INS.set(fn, name);
  return fn;
}

/** React Native, as far as the drawn pieces use it. */
export const RN = Object.freeze({
  View: standIn('View'),
  Text: standIn('Text'),
  Switch: standIn('Switch'),
  Pressable: standIn('Pressable'),
  ScrollView: standIn('ScrollView'),
  ActivityIndicator: standIn('ActivityIndicator'),
  TextInput: standIn('TextInput'),
  StyleSheet: Object.freeze({ create: (sheet) => sheet, hairlineWidth: 'StyleSheet.hairlineWidth' }),
  Platform: Object.freeze({ OS: 'android', select: (choices) => `Platform.select(${json(choices)})` }),
});
const T_STAND_IN = standIn('T');
/** The theme every piece is drawn with: each colour is its own name. */
export const THEME = new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? `theme.${key}` : undefined) });

/** The real modules the drawn code may use, loaded once. */
// Loaded by their place in the app (not relative to this file), so that a
// copy of this file loaded from another folder loads the same modules.
const appModule = (rel) => import(pathToFileURL(join(APP_ROOT, rel)).href);
const I18N = await appModule('src/i18n/index.ts');
const A11Y = await appModule('src/a11y.ts');
const TOKENS = await appModule('src/theme-tokens.ts');
const SWITCH_COLORS = await appModule('src/ui/switch-colors.ts');
export { I18N };

/**
 * How many times drawn code has called useI18n since the count was last set
 * to 0. React has a component that calls it drawn again when the language
 * changes; the count lets a check see that a piece asks for that.
 */
export const hookCalls = { useI18n: 0 };
const useI18n = () => {
  hookCalls.useI18n += 1;
  return { language: I18N.activeLanguage(), t: I18N.t, tx: I18N.tx, localize: I18N.localize };
};

/** The providers of the app's files that are not taken apart, by path. */
const FIXED_FILES = {
  'src/i18n/index.ts': I18N,
  'src/i18n/useI18n.ts': { useI18n },
  'src/i18n/T.tsx': { T: T_STAND_IN },
  'src/theme-tokens.ts': TOKENS,
  'src/a11y.ts': A11Y,
  'src/theme.ts': { useTheme: () => THEME },
  'src/ui/switch-colors.ts': SWITCH_COLORS,
};
/** The packages the drawn code may import. */
const PACKAGES = { 'react-native': RN, react: React };

// ---------------------------------------------------------------------------
// Taking the code a node needs from its file
// ---------------------------------------------------------------------------

const isConst = (st) => ts.isVariableStatement(st);

/** The top-level declarations of a file by name ({ statement }), and its value imports by local name. */
function topLevel(q, rel) {
  const decls = new Map();
  for (const st of q.parse(rel).statements) {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) decls.set(st.name.text, st);
    else if (isConst(st)) {
      for (const d of st.declarationList.declarations) {
        const names = [];
        const collect = (n) => {
          if (ts.isIdentifier(n)) names.push(n.text);
          else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) for (const e of n.elements) if (!ts.isOmittedExpression(e)) collect(e.name);
        };
        collect(d.name);
        for (const name of names) decls.set(name, st);
      }
    }
  }
  const imports = new Map();
  for (const i of q.imports(rel)) if (!i.typeOnly) imports.set(i.local, i);
  return { decls, imports };
}

/** True for a node of a type (an annotation, an interface, a type alias): its names are not values. */
const isTypeOnly = (n) => ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isTypeParameterDeclaration(n);

/** The value names a node refers to (types, property names and attribute names left out). */
function referencedIn(node) {
  const out = new Set();
  const visit = (n) => {
    if (isTypeOnly(n)) return;
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      const isName = (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n) ||
        (ts.isJsxAttribute(p) && p.name === n) || (ts.isBindingElement(p) && p.propertyName === n) ||
        (ts.isMethodDeclaration(p) && p.name === n) || (ts.isPropertyDeclaration(p) && p.name === n) ||
        ts.isJsxClosingElement(p) || (ts.isLabeledStatement(p) && p.label === n);
      if (!isName) out.add(n.text);
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

const isFunctionLike = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) ||
  ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n);

/**
 * The names a node declares outside the functions inside it (for a function,
 * its parameters and the names its body declares outside nested functions; a
 * nested function declaration's own name counts). Block scoping is not
 * followed: a name declared in a block counts for the whole function.
 */
function shallowDeclaredIn(node) {
  const out = new Set();
  const bind = (n) => {
    if (!n) return;
    if (ts.isIdentifier(n)) out.add(n.text);
    else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) for (const e of n.elements) if (!ts.isOmittedExpression(e)) bind(e.name);
  };
  const visit = (n, top) => {
    if (isTypeOnly(n)) return;
    if (!top && isFunctionLike(n)) {
      if ((ts.isFunctionDeclaration(n)) && n.name) out.add(n.name.text);
      return;
    }
    if (ts.isParameter(n) || ts.isVariableDeclaration(n)) bind(n.name);
    if ((ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isClassDeclaration(n)) && n.name) out.add(n.name.text);
    if (ts.isCatchClause(n) && n.variableDeclaration) bind(n.variableDeclaration.name);
    ts.forEachChild(n, (c) => visit(c, false));
  };
  visit(node, true);
  return out;
}

/**
 * The value names a node reads that no function inside it declares where it
 * reads them: a handler's parameter `t` hides `t` inside the handler only, so
 * a `t('…')` beside the handler still reads the `t` from outside the node.
 */
function freeIn(node) {
  const out = new Set();
  const visit = (n, bound) => {
    if (isTypeOnly(n)) return;
    if (ts.isIdentifier(n)) {
      if (referencedIn(n).has(n.text) && !bound.has(n.text)) out.add(n.text);
      return;
    }
    const inner = n !== node && isFunctionLike(n) ? new Set([...bound, ...shallowDeclaredIn(n)]) : bound;
    ts.forEachChild(n, (c) => visit(c, inner));
  };
  visit(node, new Set());
  return out;
}

const GLOBALS = new Set([...BUILT_IN_GLOBALS, 'undefined', 'NaN', 'Infinity', 'console', 'globalThis']);

/**
 * An evaluator over one source query `q` (the tree being read, or a mutant
 * overlay of it). `dir` is the scratch folder for compiled modules.
 *
 * Options, for a caller that draws code beyond the shared pieces:
 *   files         more providers of the app's files that are not taken apart,
 *                 by path ({ 'src/wallet/send.ts': { EVM_CHAIN_ID: ... } });
 *                 they are used in place of taking the file apart, and win
 *                 over this helper's own (FIXED_FILES)
 *   packages      more packages the drawn code may import, by name, also
 *                 winning over this helper's own (React Native's stand-ins,
 *                 React)
 *   transformers  TypeScript transformers run on the code taken, before it is
 *                 compiled (hookNamesTransformer below)
 */
export function createEvaluator(q, dir, { files = {}, packages = {}, transformers = [] } = {}) {
  mkdirSync(dir, { recursive: true });
  const fixedFiles = { ...FIXED_FILES, ...files };
  const packageProviders = { ...PACKAGES, ...packages };
  const exportsCache = new Map();
  let built = 0;
  const registry = (globalThis.__uiPiecesRegistry ??= new Map());

  /**
   * The closure of `roots` (nodes of file `rel`): the top-level statements of
   * the file they need, in source order; the imported names they need; and
   * the free names that are neither (for the caller's environment).
   */
  function closureOf(rel, roots) {
    const { decls, imports } = topLevel(q, rel);
    const statements = new Set();
    const imported = new Set();
    const free = new Set();
    const pending = [...roots];
    while (pending.length > 0) {
      const node = pending.pop();
      // The names the node declares outside any function inside it (a
      // statement's own names) are its own, except the top-level name it is
      // the declaration of; the names a function inside it declares hide
      // only the reads inside that function (freeIn).
      const own = new Set([...shallowDeclaredIn(node)].filter((name) => !(decls.has(name) && decls.get(name) === node)));
      for (const name of freeIn(node)) {
        if (own.has(name)) continue;
        if (decls.has(name)) {
          const st = decls.get(name);
          if (!statements.has(st)) {
            statements.add(st);
            pending.push(st);
          }
        } else if (imports.has(name)) imported.add(name);
        else if (!GLOBALS.has(name)) free.add(name);
      }
    }
    const order = q.parse(rel).statements.filter((st) => statements.has(st));
    return { statements: order, imported: [...imported], free: [...free], imports };
  }

  /** The value a file of the app exports under `name` (following re-exports), taking its code apart. */
  async function exportOf(rel, name, seen = new Set()) {
    const key = `${rel}#${name}`;
    if (exportsCache.has(key)) return exportsCache.get(key);
    if (seen.has(key)) throw new Error(`a cycle of re-exports at ${key}`);
    seen.add(key);
    if (Object.hasOwn(fixedFiles, rel)) {
      if (!(name in fixedFiles[rel])) throw new Error(`${rel} provides no ${name} here`);
      return fixedFiles[rel][name];
    }
    const sf = q.parse(rel);
    // A re-export: `export { a as name } from './x'` or `export * from './x'`.
    for (const st of sf.statements) {
      if (!ts.isExportDeclaration(st) || st.isTypeOnly || !st.moduleSpecifier || !ts.isStringLiteralLike(st.moduleSpecifier)) continue;
      const target = q.resolveModule(rel, st.moduleSpecifier.text);
      if (st.exportClause && ts.isNamedExports(st.exportClause)) {
        const el = st.exportClause.elements.find((e) => e.name.text === name);
        if (el) {
          if (target === null) throw new Error(`${rel} re-exports ${name} from a package (${st.moduleSpecifier.text})`);
          const v = await exportOf(target, (el.propertyName ?? el.name).text, seen);
          exportsCache.set(key, v);
          return v;
        }
      }
    }
    const { decls, imports } = topLevel(q, rel);
    let value;
    if (decls.has(name)) value = (await moduleOf(rel, [decls.get(name)], [name]))[name];
    else if (imports.has(name)) value = await importValue(rel, imports.get(name));
    else {
      const star = sf.statements.filter((st) => ts.isExportDeclaration(st) && !st.exportClause && st.moduleSpecifier);
      let found = false;
      for (const st of star) {
        const target = q.resolveModule(rel, st.moduleSpecifier.text);
        if (target === null) continue;
        try {
          value = await exportOf(target, name, seen);
          found = true;
          break;
        } catch {
          // Not in this one.
        }
      }
      if (!found) throw new Error(`${rel} has no ${name} to take`);
    }
    exportsCache.set(key, value);
    return value;
  }

  /** The value an import names. */
  async function importValue(rel, imp) {
    if (!imp.module.startsWith('.')) {
      const pkg = packageProviders[imp.module];
      if (!pkg) throw new Error(`${rel} imports ${imp.imported} from the package ${imp.module}, which this helper does not provide`);
      if (imp.imported === '*' || imp.imported === 'default') return pkg;
      if (!(imp.imported in pkg)) throw new Error(`the stand-in for ${imp.module} has no ${imp.imported} (imported by ${rel})`);
      return pkg[imp.imported];
    }
    const target = q.resolveModule(rel, imp.module);
    if (target === null) throw new Error(`${rel} imports ${imp.module}, which does not resolve`);
    if (imp.imported === '*' || imp.imported === 'default') throw new Error(`${rel} imports ${imp.module} as ${imp.imported}, which this helper does not take apart`);
    return exportOf(target, imp.imported);
  }

  /**
   * Compiles the statements of `rel` that `roots` need, with `body` (more
   * code, written after them), and loads it: returns the values of `names`
   * (top-level names of the file, or names `body` defines).
   */
  async function moduleOf(rel, roots, names, body = '', extraRoots = []) {
    const { statements, imported, imports } = closureOf(rel, [...roots, ...extraRoots]);
    const id = `m${(built += 1)}`;
    const provided = {};
    for (const name of imported) provided[name] = await importValue(rel, imports.get(name));
    registry.set(id, provided);
    const text = [
      `const __provided = globalThis.__uiPiecesRegistry.get(${json(id)});`,
      ...imported.map((n) => `const ${n} = __provided[${json(n)}];`),
      ...statements.map((st) => st.getText(q.parse(rel))),
      body,
      `export const __names = { ${names.join(', ')} };`,
    ].join('\n');
    const out = ts.transpileModule(text, {
      fileName: `${id}.tsx`,
      reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      ...(transformers.length > 0 ? { transformers: { before: transformers } } : {}),
    });
    const errors = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
    if (errors.length > 0) throw new Error(`the code taken from ${rel} does not compile: ${ts.flattenDiagnosticMessageText(errors[0].messageText, ' ')}`);
    const code = out.outputText.replace(/(["'])react\/jsx-runtime\1/g, `'${JSX_RUNTIME}'`);
    const file = join(dir, `${id}.mjs`);
    writeFileSync(file, code);
    const mod = await import(pathToFileURL(file).href);
    return mod.__names;
  }

  return {
    q,
    /** A top-level function (or const) of `rel`, with what it needs. */
    async component(rel, name) {
      return exportOf(rel, name);
    },
    /**
     * One expression of `rel` (a JSX element, or a ?: of two) as a function of
     * its free names: { fn(env), free }. The free names are the ones the
     * expression names that the file neither declares at its top nor imports.
     */
    async expression(rel, node) {
      const { free } = closureOf(rel, [node]);
      const text = `function __expression(__env) {\n  const { ${free.join(', ')} } = __env;\n  return (${node.getText(q.parse(rel))});\n}`;
      const { __expression } = await moduleOf(rel, [], ['__expression'], text, [node]);
      return { fn: __expression, free };
    },
    /** The names `node` of `rel` would take from the environment. */
    freeNames(rel, node) {
      return closureOf(rel, [node]).free;
    },
    /**
     * Sibling JSX elements of `rel`, drawn together as a fragment, with
     * `locals` (variable statements of the function around them, in source
     * order, each declaring plain names) evaluated before them, as a function
     * of their free names: { fn(env), free }. The free names are the ones the
     * elements and the locals name that the file neither declares at its top
     * nor imports, and that the locals do not declare. A local whose
     * initializer throws takes `env.__fallback(name)` instead, so that one
     * value the environment cannot make does not stop the drawing.
     */
    async fragment(rel, nodes, locals = []) {
      const sf = q.parse(rel);
      const own = new Set();
      for (const st of locals) {
        for (const d of st.declarationList.declarations) {
          if (!ts.isIdentifier(d.name) || !d.initializer) throw new Error(`a local of ${rel} that is not a plain name with a value: ${d.getText(sf)}`);
          own.add(d.name.text);
        }
      }
      const free = closureOf(rel, [...locals, ...nodes]).free.filter((n) => !own.has(n)).sort();
      const localText = locals.flatMap((st) => st.declarationList.declarations.map((d) =>
        `  const ${d.name.text} = __local(${json(d.name.text)}, () => (${d.initializer.getText(sf)}));`));
      const text = [
        'function __expression(__env) {',
        `  const { ${free.join(', ')} } = __env;`,
        '  const __local = (name, make) => {',
        '    try {',
        '      return make();',
        '    } catch {',
        '      return __env.__fallback(name);',
        '    }',
        '  };',
        ...localText,
        `  return (<>${nodes.map((n) => n.getText(sf)).join('\n')}</>);`,
        '}',
      ].join('\n');
      const { __expression } = await moduleOf(rel, [], ['__expression'], text, [...locals, ...nodes]);
      return { fn: __expression, free };
    },
  };
}

/**
 * A stand-in for a value of a screen that a drawing cannot make (the state
 * around a field, a prop, a value a hook returns), known by `path`: reading a
 * property gives the stand-in of `path.property`, calling it gives the
 * stand-in of `path(…)`, and as text, as JSON or as a drawn function it is
 * `‹path›`. It has no keys of its own (a spread of it adds nothing) and is not
 * iterable. Two drawings that read the same paths draw the same texts, and a
 * prop that reads another path is drawn differently.
 */
export function symbolic(path) {
  const shown = `‹${path}›`;
  return new Proxy(() => undefined, {
    get(_target, key) {
      if (key === Symbol.toPrimitive || key === 'toString' || key === 'valueOf' || key === 'toJSON') return () => shown;
      if (key === FN_NAME) return shown;
      if (typeof key === 'symbol' || key === 'then' || key === '$$typeof') return undefined;
      return symbolic(`${path}.${key}`);
    },
    apply: () => symbolic(`${path}(…)`),
    has: () => false,
    ownKeys: () => [],
    getOwnPropertyDescriptor: () => undefined,
  });
}

export function removeScratch(dir) {
  rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** A style as React Native flattens it, keys sorted; undefined, null and false left out. */
export function flattenStyle(style) {
  const out = {};
  const add = (s) => {
    if (s === null || s === undefined || s === false || s === '') return;
    if (Array.isArray(s)) {
      for (const x of s) add(x);
      return;
    }
    if (typeof s !== 'object') {
      out[`(not a style: ${json(s)})`] = true;
      return;
    }
    for (const [k, v] of Object.entries(s)) {
      if (v === undefined) delete out[k];
      else out[k] = v;
    }
  };
  add(style);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** A function's name for the drawing: the name an environment gave it, or "(a function)". */
export const FN_NAME = Symbol('fn name');
export function named(name) {
  const fn = () => undefined;
  fn[FN_NAME] = name;
  return fn;
}

function plainValue(v) {
  if (typeof v === 'function') return `fn:${v[FN_NAME] ?? '(a function)'}`;
  if (Array.isArray(v)) return v.map(plainValue);
  if (v && typeof v === 'object') {
    if (React.isValidElement(v)) return { element: draw(v) };
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, plainValue(x)]));
  }
  return v;
}

const STYLE_PROPS = /^(style|[A-Za-z]+Style)$/;

/**
 * What an element renders, as plain data: a list of nodes, each a string or
 * { el, props, children }. Components of the app are called (as React would,
 * with their props); stand-ins are drawn; <T> is drawn as the text it renders.
 */
export function draw(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return [];
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap((n) => draw(n));
  if (!React.isValidElement(node)) return [`(not an element: ${json(node)})`];
  const { type, props } = node;
  if (type === React.Fragment) return draw(props.children);
  if (type === T_STAND_IN) {
    if (typeof props.children !== 'string') return [`(a <T> whose child is not one string: ${json(draw(props.children))})`];
    return [I18N.localize(props.children)];
  }
  if (STAND_INS.has(type)) {
    const out = {};
    for (const [k, v] of Object.entries(props)) {
      if (k === 'children' || v === undefined) continue;
      out[k] = STYLE_PROPS.test(k) ? flattenStyle(v) : plainValue(v);
    }
    const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
    return [{ el: STAND_INS.get(type), props: sorted, children: draw(props.children) }];
  }
  if (typeof type === 'function') return draw(type(props));
  return [`(an element of an unknown kind: ${String(type)})`];
}

/** A short hash of a drawing. */
export const hashOf = (drawing) => createHash('sha256').update(json(drawing)).digest('hex').slice(0, 16);

/** Every combination of the values of `choices` ({ name: [values] }), in a fixed order. */
export function combinations(choices) {
  let out = [{}];
  for (const [name, values] of Object.entries(choices)) out = out.flatMap((c) => values.map((v) => ({ ...c, [name]: v })));
  return out;
}

/** Runs `fn` with the app's language set to `lang`, restoring English after. */
export function inLanguage(lang, fn) {
  I18N.setActiveLanguage(lang);
  try {
    return fn();
  } finally {
    I18N.setActiveLanguage('en');
  }
}

// ---------------------------------------------------------------------------
// Drawing a component that calls React's hooks
// ---------------------------------------------------------------------------

/** The hooks of React whose calls hookNamesTransformer names. */
const REACT_HOOKS = new Set(['useState', 'useReducer', 'useCallback', 'useMemo', 'useRef', 'useEffect', 'useLayoutEffect',
  'useInsertionEffect', 'useSyncExternalStore', 'useContext']);
/** The start of the extra argument that names a hook call. */
export const HOOK_MARK = '‹hook›';

/**
 * A TypeScript transformer that gives each call of one of React's hooks one
 * more argument, a string naming it: the name it is declared under
 * (`const [sent, setSent] = useState(...)` is named "sent", `const value =
 * useMemo(...)` "value", an object pattern "{ a, b }"), or, for a call that
 * declares nothing (an effect), the hook and its number among the calls of
 * that hook in the code taken ("useEffect 2"). React ignores an argument
 * more; the stand-ins of createHookStandIns read it.
 */
export function hookNamesTransformer(context) {
  const f = context.factory;
  const counts = new Map();
  const isHook = (n) => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && REACT_HOOKS.has(n.expression.text);
  const bindingName = (name) => {
    if (ts.isIdentifier(name)) return name.text;
    if (ts.isArrayBindingPattern(name)) {
      const first = name.elements[0];
      return first && !ts.isOmittedExpression(first) ? bindingName(first.name) : '(unnamed)';
    }
    if (ts.isObjectBindingPattern(name)) return `{ ${name.elements.map((e) => bindingName(e.name)).join(', ')} }`;
    return '(unnamed)';
  };
  const marked = (call, name, visit) => f.updateCallExpression(call, call.expression, call.typeArguments,
    [...call.arguments.map((a) => ts.visitNode(a, visit)), f.createStringLiteral(`${HOOK_MARK}${name}`)]);
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer && isHook(node.initializer)) {
      return f.updateVariableDeclaration(node, node.name, node.exclamationToken, node.type, marked(node.initializer, bindingName(node.name), visit));
    }
    if (isHook(node)) {
      const hook = node.expression.text;
      const n = (counts.get(hook) ?? 0) + 1;
      counts.set(hook, n);
      return marked(node, `${hook} ${n}`, visit);
    }
    return ts.visitEachChild(node, visit, context);
  };
  return (sf) => ts.visitNode(sf, visit);
}

/** The arguments a function given as a prop is called with when it is drawn: one stand-in text per place. */
export const PROP_CALL_ARGUMENTS = Object.freeze(['‹arg1›', '‹arg2›', '‹arg3›', '‹arg4›', '‹arg5›', '‹arg6›']);

/**
 * Stand-ins for React's hooks, and the drawing of what a component that calls
 * them renders. One instance holds:
 *
 *   react             a provider for the package 'react' (give it to
 *                     createEvaluator as packages.react, with
 *                     hookNamesTransformer among its transformers): React
 *                     itself, with its hooks and createContext replaced
 *   render(C, props, { state, runThrough, contexts })
 *                     calls the component C once as React would render it and
 *                     returns { element, calls, drawing }: the element it
 *                     returned, every call recorded while it ran and while its
 *                     tree was drawn, in order, and that tree drawn by
 *                     drawKeyed (left out with { draw: false })
 *   recorder(name, impl)
 *                     a function that records each call (its name and its
 *                     arguments, described) and then runs `impl`, if given,
 *                     with the same arguments; it can be called with `new`
 *   nameValue(v, name)
 *                     names an object or a function: it is then described as
 *                     ‹name›, wherever it appears
 *   describe(v)       a value as plain data (see below)
 *   withTrace(run)    runs `run` and returns { value, calls } with the calls
 *                     recorded meanwhile
 *
 * The hooks during render: useState answers the state's value under the
 * hook's name when the state has one, and its initial value otherwise
 * (calling it when it is a function), with a recorder "setState(<name>)" as
 * its setter; useCallback answers a recorder named by the hook's name, which
 * runs the function given only for the names in `runThrough`; useMemo calls
 * its function; useRef answers { current: initial }; the effects are recorded
 * and never run; useSyncExternalStore answers getSnapshot(); useContext
 * answers what `contexts` holds for the context, or the context's default.
 * Each hook call is recorded with its name (and its dependencies, described).
 * createContext answers a context whose Provider and Consumer are stand-in
 * elements ("Context.Provider", "Context.Consumer"). A hook called outside
 * render throws.
 *
 * `describe`: undefined is "(undefined)"; a named value is ‹name›; another
 * function "fn:<the name drawn functions get>" (see FN_NAME); an element
 * "<element Type key>"; arrays and objects member by member (keys sorted,
 * undefined members left out), six levels deep.
 *
 * `drawKeyed(node)`: an element of a stand-in is { el, key (when it has one),
 * props, children }; children are slots, one per child React sees in that
 * place, an empty slot (null, false, undefined) drawn as null, so that a view
 * that moves to another slot shows; an array child is { array: [...] }; a
 * component of the app is called and its drawing put in its place (when the
 * element has a key, as { component, key, renders }). A prop is drawn as
 * `draw` draws it (styles flattened), except: a function given as a prop is
 * { fn, calls, returned }, the calls recorded while it is called with
 * PROP_CALL_ARGUMENTS (or { fn, threw }); an object is drawn member by member
 * in the same way; a named value is ‹name›.
 */
export function createHookStandIns() {
  const traces = [];
  const names = new WeakMap();
  let scope = null;

  const nameValue = (v, name) => {
    names.set(v, name);
    return v;
  };
  const record = (entry) => {
    if (traces.length > 0) traces[traces.length - 1].push(entry);
  };
  const isNamed = (v) => (typeof v === 'object' || typeof v === 'function') && v !== null && names.has(v);

  function describe(v, depth = 0) {
    if (v === undefined) return '(undefined)';
    if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
    if (typeof v === 'bigint') return `${v}n`;
    if (typeof v === 'symbol') return String(v);
    if (isNamed(v)) return `‹${names.get(v)}›`;
    if (typeof v === 'function') return `fn:${v[FN_NAME] ?? '(a function)'}`;
    if (React.isValidElement(v)) return `<element ${typeof v.type === 'function' ? STAND_INS.get(v.type) ?? v.type.name : String(v.type)}${v.key === null ? '' : ` key=${v.key}`}>`;
    if (depth >= 6) return '(deeper)';
    if (Array.isArray(v)) return v.map((x) => describe(x, depth + 1));
    return Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, describe(v[k], depth + 1)]));
  }

  function recorder(name, impl = null) {
    const fn = function recorded(...args) {
      record({ call: name, args: args.map((a) => describe(a)) });
      return impl ? impl.apply(this, args) : undefined;
    };
    fn[FN_NAME] = name;
    return fn;
  }

  function withTrace(run) {
    const calls = [];
    traces.push(calls);
    try {
      return { value: run(), calls };
    } finally {
      traces.pop();
    }
  }

  /** [the hook's name, the arguments without it]. */
  const split = (args) => {
    const last = args[args.length - 1];
    return typeof last === 'string' && last.startsWith(HOOK_MARK) ? [last.slice(HOOK_MARK.length), args.slice(0, -1)] : ['(unnamed)', args];
  };
  const during = (hook) => {
    if (scope === null) throw new Error(`${hook} was called outside a render`);
    return scope;
  };
  const effect = (hook) => (...a) => {
    const [name, [, deps]] = split(a);
    during(hook);
    record({ hook, name, deps: deps === undefined ? '(after every render)' : describe(deps) });
  };
  const hooks = {
    useState: (...a) => {
      const [name, [initial]] = split(a);
      const s = during('useState');
      record({ hook: 'useState', name });
      const value = Object.hasOwn(s.state, name) ? s.state[name] : typeof initial === 'function' ? initial() : initial;
      return [value, recorder(`setState(${name})`)];
    },
    useReducer: (...a) => {
      const [name, [, initial, init]] = split(a);
      const s = during('useReducer');
      record({ hook: 'useReducer', name });
      const value = Object.hasOwn(s.state, name) ? s.state[name] : init ? init(initial) : initial;
      return [value, recorder(`dispatch(${name})`)];
    },
    useCallback: (...a) => {
      const [name, [fn, deps]] = split(a);
      const s = during('useCallback');
      record({ hook: 'useCallback', name, deps: describe(deps) });
      return recorder(name, s.runThrough.has(name) ? fn : null);
    },
    useMemo: (...a) => {
      const [name, [make, deps]] = split(a);
      during('useMemo');
      record({ hook: 'useMemo', name, deps: describe(deps) });
      return make();
    },
    useRef: (...a) => {
      const [name, [initial]] = split(a);
      during('useRef');
      record({ hook: 'useRef', name });
      return { current: initial };
    },
    useEffect: effect('useEffect'),
    useLayoutEffect: effect('useLayoutEffect'),
    useInsertionEffect: effect('useInsertionEffect'),
    useSyncExternalStore: (...a) => {
      const [name, [subscribe, getSnapshot]] = split(a);
      during('useSyncExternalStore');
      record({ hook: 'useSyncExternalStore', name, subscribe: describe(subscribe), getSnapshot: describe(getSnapshot) });
      return getSnapshot();
    },
    useContext: (...a) => {
      const [name, [context]] = split(a);
      const s = during('useContext');
      record({ hook: 'useContext', name });
      return s.contexts.has(context) ? s.contexts.get(context) : context.defaultValue;
    },
    createContext: (defaultValue) => ({ defaultValue, Provider: standIn('Context.Provider'), Consumer: standIn('Context.Consumer') }),
  };
  const react = { ...React, ...hooks };
  react.default = react;

  function propValue(v, depth = 0) {
    if (isNamed(v)) return `‹${names.get(v)}›`;
    if (typeof v === 'function') {
      const fn = v[FN_NAME] ?? '(a function)';
      try {
        const { value, calls } = withTrace(() => v(...PROP_CALL_ARGUMENTS));
        return { fn, calls, returned: describe(value) };
      } catch (e) {
        return { fn, threw: String(e && e.message) };
      }
    }
    if (React.isValidElement(v)) return { element: drawKeyed(v) };
    if (depth >= 6) return describe(v);
    if (Array.isArray(v)) return v.map((x) => propValue(x, depth + 1));
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, propValue(v[k], depth + 1)]));
    }
    return describe(v);
  }

  const slotsOf = (children) => (children === undefined ? [] : Array.isArray(children) ? children.map((c) => drawKeyed(c)) : [drawKeyed(children)]);

  function drawKeyed(node) {
    if (node === null || node === undefined || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return { array: node.map((n) => drawKeyed(n)) };
    if (!React.isValidElement(node)) return `(not an element: ${json(describe(node))})`;
    const { type, props, key } = node;
    const keyed = key === null || key === undefined ? {} : { key };
    if (type === React.Fragment) return { fragment: true, ...keyed, children: slotsOf(props.children) };
    if (type === T_STAND_IN) {
      if (typeof props.children !== 'string') return `(a <T> whose child is not one string: ${json(describe(props.children))})`;
      return I18N.localize(props.children);
    }
    if (STAND_INS.has(type)) {
      const out = {};
      for (const [k, v] of Object.entries(props)) {
        if (k === 'children' || v === undefined) continue;
        out[k] = STYLE_PROPS.test(k) ? flattenStyle(v) : propValue(v);
      }
      const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
      return { el: STAND_INS.get(type), ...keyed, props: sorted, children: slotsOf(props.children) };
    }
    if (typeof type === 'function') {
      const rendered = drawKeyed(type(props));
      return key === null || key === undefined ? rendered : { component: type.name || '(anonymous)', key, renders: rendered };
    }
    return `(an element of an unknown kind: ${String(type)})`;
  }

  function render(Component, props, { state = {}, runThrough = [], contexts = new Map(), draw: drawIt = true } = {}) {
    scope = { state, runThrough: new Set(runThrough), contexts };
    const calls = [];
    traces.push(calls);
    try {
      const element = Component(props);
      const drawing = drawIt ? drawKeyed(element) : null;
      return { element, calls, drawing };
    } finally {
      traces.pop();
      scope = null;
    }
  }

  return { react, render, recorder, nameValue, describe, withTrace, drawKeyed };
}
