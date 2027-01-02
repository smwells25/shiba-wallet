// A helper for the checks of a screen's flow (not a suite): a screen run under
// Node, its handlers pressed as a person would press them, and everything it
// does recorded as a trace. A screen is described by a table (its files, the
// name of its component, its stand-ins and its world's defaults; see
// flowTrace below); swap-trace.mjs is the Swap screen's table.
//
// Node cannot render a React Native screen, so this helper runs the screen's
// own code with everything around it replaced:
//
//   - The screen's files are compiled from source with the app's TypeScript:
//     the table's screen file and every file under the table's screen folder.
//     Every other module the screen loads is a stand-in from the table, chosen
//     by the module's resolved path (so the same stand-in serves the screen and
//     any file split out of it). An import the table has no stand-in for is
//     refused when the files are loaded, never guessed.
//   - React is a small stand-in of its own: useState, useRef, useEffect,
//     useCallback and useMemo with React's rules for the parts a screen can
//     observe (state kept per hook in call order, a state set during a render
//     renders the component again before anything else, a set outside a
//     render asks for one render later, effects run after the render when
//     their dependencies changed, the old cleanup first). Renders happen on a
//     macrotask, after every promise already settled has run, which is where
//     React Native's scheduler puts the render of a set made after an await.
//     A component of the screen's files met in the tree is called, as React
//     would, with hooks of its own.
//   - Every `const [x, setX] = useState(...)` of the screen's files is named
//     by its state variable, so each set is recorded as ['set', 'x', value].
//   - The table's stand-ins record each call with its arguments
//     (['call', name, args]) and answer from the scenario's world: a list of
//     answers per function, consumed in order, or a failure per call
//     (standInKit below makes such functions).
//
// A scenario mounts the screen (with the scenario's `route`, when it gives one,
// as the screen's route prop) and then does what a person does: types into a
// field, presses a button by its title, turns a switch. A step may also change
// the world (what the stand-ins answer from then on) or the wallet's context
// (['wallet', changes] in the trace: a new context value, so the screen
// renders again, as React renders a context's consumers when its provider
// gives a new value), or close the screen (['unmount'] in the trace: every
// effect's cleanup runs, the screen's own first and then its children's, each
// in the order of its hooks, as React runs them when a screen leaves; nothing
// is rendered after it, and a state set made after it is still recorded, so
// a late answer applied to a closed screen shows). After each step the trace gets
// ['view', { headers, buttons, renders }]: the headers and the buttons (with
// their disabled state) of the view the person lands on, and how many renders
// the step took. A render that throws, on mount or on a later task, ends the
// scenario with ['error', 'render: <message>'].
//
// A screen that takes no props reaches its navigation through React
// Navigation's hooks instead: navigationHooks below is the stand-in of
// useNavigation and useFocusEffect, which a table gives as the module
// '@react-navigation/native'. The screen is focused when it mounts; a step
// { focus: false } leaves it for another screen and { focus: true } comes
// back to it (['focus', false|true] in the trace), as React Navigation's
// blur and focus events do.
//
// Two more pieces serve the checks of a flow's steps and worlds:
//
//   - recordArguments(): fakes of effects that record every argument a step
//     passes, so that a check asks for one by the effect's name, the
//     argument's name or position and the path of an option inside it.
//   - confusableProblems() and scenarioConfusableProblems(): the rule that a
//     world gives a different value to each role that a step could pass in
//     place of another of the same kind (two addresses, two endpoints, two
//     amounts, two chain ids). A table declares its roles by kind; see
//     confusableProblems for why.
//
// What the trace cannot show: pixels, the native side, React's own timing
// beyond the rules above, and the stand-ins' modules themselves (each is
// checked by its own suite).
//
// Its own suite is check-flow-trace.mjs.

import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';
import { APP_ROOT } from './source-query.mjs';

// ---------------------------------------------------------------------------
// Values as the trace shows them
// ---------------------------------------------------------------------------

/** A value as plain data: a bigint as "<n>n", a function as "ƒ", a tagged stand-in object as "#<tag>", an error by its message. */
export function shown(v, depth = 0) {
  if (v === undefined) return '‹undefined›';
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'bigint') return `${v}n`;
  if (typeof v === 'function') return 'ƒ';
  if (v instanceof Error) return { error: v.message };
  if (depth > 5) return '…';
  if (Array.isArray(v)) return v.map((x) => shown(x, depth + 1));
  if (typeof v === 'object') {
    if (typeof v.__tag === 'string') return `#${v.__tag}`;
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shown(v[k], depth + 1)]));
  }
  return String(v);
}

// ---------------------------------------------------------------------------
// The React stand-in
// ---------------------------------------------------------------------------

const FRAGMENT = Symbol.for('flow-trace.fragment');

/**
 * The stand-in React for one run: `{ react, jsxRuntime, renderInstance,
 * isRendering }`. `env.stateChanged(inst)` is called on every state set with
 * the instance whose state changed.
 */
export function createReact(env) {
  let current = null;
  const hookOf = (init) => {
    const inst = current;
    if (!inst) throw new Error('a hook was called outside a render');
    const i = inst.cursor;
    inst.cursor += 1;
    if (!(i in inst.hooks)) inst.hooks[i] = init();
    return inst.hooks[i];
  };
  const depsChanged = (a, b) => a === undefined || b === undefined || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));
  const react = {
    Fragment: FRAGMENT,
    useState(initial) {
      const inst = current;
      const slot = hookOf(() => ({ value: typeof initial === 'function' ? initial() : initial }));
      if (!slot.set) {
        slot.set = (next) => {
          slot.value = typeof next === 'function' ? next(slot.value) : next;
          env.stateChanged(inst);
        };
        slot.set.__slot = slot;
      }
      return [slot.value, slot.set];
    },
    useRef(initial) {
      return hookOf(() => ({ current: initial }));
    },
    useEffect(fn, deps) {
      const inst = current;
      const slot = hookOf(() => ({ deps: undefined, cleanup: undefined, ran: false }));
      if (!slot.ran || deps === undefined || depsChanged(slot.deps, deps)) inst.pendingEffects.push(() => {
        if (typeof slot.cleanup === 'function') slot.cleanup();
        slot.cleanup = fn();
        slot.deps = deps;
        slot.ran = true;
      });
    },
    useCallback(fn, deps) {
      const slot = hookOf(() => ({ deps: undefined, value: undefined, ran: false }));
      if (!slot.ran || depsChanged(slot.deps, deps)) Object.assign(slot, { deps, value: fn, ran: true });
      return slot.value;
    },
    useMemo(make, deps) {
      const slot = hookOf(() => ({ deps: undefined, value: undefined, ran: false }));
      if (!slot.ran || depsChanged(slot.deps, deps)) Object.assign(slot, { deps, value: make(), ran: true });
      return slot.value;
    },
  };
  react.default = react;
  const jsxRuntime = {
    Fragment: FRAGMENT,
    jsx: (type, props, key) => ({ type, props: props ?? {}, key }),
    jsxs: (type, props, key) => ({ type, props: props ?? {}, key }),
  };
  /** Renders one instance's function: again at once while it sets its own state during the render. */
  function renderInstance(inst, fn, props) {
    for (let round = 0; ; round += 1) {
      if (round > 50) throw new Error('a component set its state during every render (more than 50 in a row)');
      inst.cursor = 0;
      inst.pendingEffects = [];
      inst.renderAgain = false;
      const previous = current;
      current = inst;
      let out;
      try {
        out = fn(props);
      } finally {
        current = previous;
      }
      if (!inst.renderAgain) return out;
    }
  }
  return { react, jsxRuntime, renderInstance, isRendering: (inst) => current === inst };
}

// ---------------------------------------------------------------------------
// Loading the screen's files
// ---------------------------------------------------------------------------

/** The file a relative specifier names from `rel`, or null. */
function resolveRel(rel, spec, exists) {
  const base = posix.normalize(posix.join(posix.dirname(rel), spec));
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) if (exists(c)) return c;
  return null;
}

/**
 * The text of a screen file with each `const [x, setX] = useState(...)` named
 * for the trace: the initializer becomes `__traceNamed("x", useState(...))`.
 */
export function namedStateText(rel, text) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isArrayBindingPattern(n.name) && n.initializer && ts.isCallExpression(n.initializer)) {
      const callee = n.initializer.expression;
      const isUseState = (ts.isIdentifier(callee) && callee.text === 'useState') || (ts.isPropertyAccessExpression(callee) && callee.name.text === 'useState');
      const [first, second] = n.name.elements;
      if (isUseState && first && second && !ts.isOmittedExpression(first) && !ts.isOmittedExpression(second) && ts.isIdentifier(first.name)) {
        edits.push([n.initializer.getStart(sf), n.initializer.getEnd(), first.name.text]);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  let out = text;
  for (const [start, end, name] of edits.sort((a, b) => b[0] - a[0])) {
    out = `${out.slice(0, start)}__traceNamed(${JSON.stringify(name)}, ${out.slice(start, end)})${out.slice(end)}`;
  }
  return out;
}

/** The value imports of a file: [{ module, names: [imported name], default, namespace }]. */
function valueImportsOf(rel, text) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteralLike(st.moduleSpecifier)) continue;
    const clause = st.importClause;
    if (clause?.isTypeOnly) continue;
    const entry = { spec: st.moduleSpecifier.text, names: [], default: false, namespace: false };
    if (clause?.name) entry.default = true;
    const nb = clause?.namedBindings;
    if (nb && ts.isNamespaceImport(nb)) entry.namespace = true;
    if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if (!el.isTypeOnly) entry.names.push((el.propertyName ?? el.name).text);
    out.push(entry);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The world and the recorded stand-ins
// ---------------------------------------------------------------------------

/**
 * A run's world: the trace, the answers of the stand-ins and their counters.
 * `world.returns[name]` is a list of answers consumed one per call (an
 * answer that is a function is called with the arguments); `world.fails[name]`
 * a list of booleans or messages consumed one per call (truthy: the call
 * fails with that message, or "<name> failed"). The table's `defaults` come
 * next (a copy of them), then a copy of the scenario's own world.
 */
export function createWorld(defaults, scenarioWorld) {
  const world = {
    trace: [],
    returns: {},
    fails: {},
    count: 0,
    ...structuredClone(defaults ?? {}),
    ...structuredClone(scenarioWorld ?? {}),
  };
  return world;
}

/**
 * The pieces a table's stand-ins are made of, for one world: `push` adds an
 * event to the trace; `answer(name, fallback, args)` takes the next answer of
 * `world.returns[name]` or else calls the fallback; `failure(name)` takes the
 * next entry of `world.fails[name]` and gives the Error to throw, or null;
 * `sync(name, fallback)` and `async_(name, fallback)` make a stand-in
 * function that records ['call', name, shown arguments], then fails or
 * answers.
 */
export function standInKit(world) {
  const push = (e) => world.trace.push(e);
  const answer = (name, fallback, args) => {
    const list = world.returns[name];
    if (Array.isArray(list) && list.length > 0) {
      const a = list.shift();
      return typeof a === 'function' ? a(...args) : a;
    }
    return fallback(...args);
  };
  const failure = (name) => {
    const list = world.fails[name];
    if (Array.isArray(list) && list.length > 0) {
      const f = list.shift();
      if (f) return new Error(typeof f === 'string' ? f : `${name} failed`);
    }
    return null;
  };
  /** A recorded synchronous stand-in. */
  const sync = (name, fallback = () => undefined) => (...args) => {
    push(['call', name, args.map((a) => shown(a))]);
    const err = failure(name);
    if (err) throw err;
    return answer(name, fallback, args);
  };
  /** A recorded asynchronous stand-in (the answer may itself be a promise). */
  const async_ = (name, fallback = () => undefined) => async (...args) => {
    push(['call', name, args.map((a) => shown(a))]);
    const err = failure(name);
    if (err) throw err;
    return answer(name, fallback, args);
  };
  return { push, answer, failure, sync, async_ };
}

// ---------------------------------------------------------------------------
// One run
// ---------------------------------------------------------------------------

/** The compiled text of each screen file, by path and source text (a run compiles each text once). */
const COMPILED = new Map();
function compiled(rel, text) {
  const key = `${rel}\0${text}`;
  if (!COMPILED.has(key)) {
    COMPILED.set(key, ts.transpileModule(namedStateText(rel, text), {
      fileName: rel,
      reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }));
  }
  return COMPILED.get(key);
}

/**
 * Loads a table's screen files (from the table's root, with the table's
 * `files` and then `overlay` texts by path in place of files; a text of null
 * is a file that does not exist) against a world, and returns
 * { Screen, env, files }.
 */
function loadScreen(table, world, overlay) {
  const env = {};
  let scheduled = false;
  let renders = 0;
  const stateChanged = (inst) => {
    if (env.React.isRendering(inst)) {
      inst.renderAgain = true;
      return;
    }
    if (!scheduled) {
      scheduled = true;
      setImmediate(() => {
        scheduled = false;
        // A render that throws on a later task is handed to the scenario's run
        // (which records it and ends the scenario) instead of escaping.
        try {
          env.renderRoot();
        } catch (e) {
          env.renderFailed(e);
        }
      });
    }
  };
  env.React = createReact({ stateChanged });
  env.renderFailed = (e) => {
    throw e;
  };
  // A render asked for from outside the screen (a context's new value).
  env.requestRender = () => stateChanged({});
  env.isScheduled = () => scheduled;
  env.renders = () => renders;
  env.countRender = () => {
    renders += 1;
  };
  const standIns = table.makeStandIns(world, env);
  const given = table.files || overlay ? { ...table.files, ...overlay } : null;
  const isScreenFile = (rel) => isScreenFileOf(table, rel);
  const textOf = (rel) => (given && Object.hasOwn(given, rel) ? given[rel] : readFileSync(join(table.appRoot, rel), 'utf8'));
  const exists = (rel) => (given && Object.hasOwn(given, rel) ? given[rel] !== null : existsSync(join(table.appRoot, rel)) && statSync(join(table.appRoot, rel)).isFile());
  const cache = new Map();
  const traceNamed = (name, pair) => {
    const [value, set] = pair;
    const slot = set.__slot;
    slot.named ??= (next) => {
      set(next);
      world.trace.push(['set', name, shown(slot.value)]);
    };
    return [value, slot.named];
  };
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const text = textOf(rel);
    // Every value import is provided, or the load is refused.
    for (const imp of valueImportsOf(rel, text)) {
      const key = imp.spec.startsWith('.') ? resolveRel(rel, imp.spec, exists) : imp.spec;
      if (key === null) throw new Error(`${rel} imports ${imp.spec}, which does not resolve`);
      if (isScreenFile(key)) continue;
      const mod = standIns[key];
      if (!mod) throw new Error(`no stand-in for the module ${key} (imported by ${rel})`);
      for (const name of imp.names) if (!(name in mod)) throw new Error(`the stand-in for ${key} has no ${name} (imported by ${rel})`);
      // A namespace import is given only where the table names the module (its stand-in is the namespace).
      if (imp.namespace && Array.isArray(table.namespaceModules) && table.namespaceModules.includes(key)) continue;
      if (imp.namespace) throw new Error(`${rel} imports ${imp.spec} as a namespace, which this helper does not provide`);
    }
    const out = compiled(rel, text);
    const errors = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
    if (errors.length > 0) throw new Error(`${rel} does not compile: ${ts.flattenDiagnosticMessageText(errors[0].messageText, ' ')}`);
    const module = { exports: {} };
    cache.set(rel, module);
    const requireFrom = (spec) => {
      const key = spec.startsWith('.') ? resolveRel(rel, spec, exists) : spec;
      if (key !== null && isScreenFile(key)) return load(key);
      const mod = standIns[key];
      if (!mod) throw new Error(`no stand-in for the module ${spec} (required by ${rel})`);
      return { __esModule: true, default: mod.default ?? mod, ...mod };
    };
    // eslint-disable-next-line no-new-func
    new Function('require', 'module', 'exports', '__traceNamed', out.outputText)(requireFrom, module, module.exports, traceNamed);
    return module.exports;
  };
  const screen = load(table.screenFile);
  if (typeof screen[table.component] !== 'function') throw new Error(`${table.screenFile} exports no ${table.component} function`);
  return { Screen: screen[table.component], env, files: [...cache.keys()] };
}

/** Whether `rel` is one of the table's own screen files (compiled, never a stand-in). */
function isScreenFileOf(table, rel) {
  return rel === table.screenFile || (table.screenFolder !== null && rel.startsWith(table.screenFolder));
}

/** Every element of a rendered tree, depth first. */
export function elementsOf(tree) {
  const out = [];
  const walk = (n) => {
    if (n === null || n === undefined || typeof n === 'boolean' || typeof n === 'string' || typeof n === 'number') return;
    if (Array.isArray(n)) {
      n.forEach(walk);
      return;
    }
    out.push(n);
    walk(n.props?.children);
  };
  walk(tree);
  return out;
}

/** The text an element shows: its string children (a <T>'s English), joined. */
export function textOf(n) {
  if (n === null || n === undefined || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join('');
  return textOf(n.props?.children);
}

/**
 * Runs one scenario of a table: mounts the screen in a fresh world and does
 * its steps. Returns the trace. A step that cannot be done ends the scenario
 * with an ['error', message] event (a missing button is a difference, never a
 * pass). `onView`, when given, is called with every element of the rendered
 * tree each time a view is recorded (it adds nothing to the trace).
 */
async function runScenarioOf(table, scenario, { overlay = null, onView = null } = {}) {
  const world = createWorld(table.defaults, scenario.world);
  const unhandled = (e) => world.trace.push(['unhandled rejection', e instanceof Error ? e.message : String(e)]);
  process.on('unhandledRejection', unhandled);
  try {
    let loaded;
    try {
      loaded = loadScreen(table, world, overlay);
    } catch (e) {
      return [['error', `load: ${e.message}`]];
    }
    const { Screen, env } = loaded;
    const root = { hooks: [], cursor: 0, pendingEffects: [] };
    const children = new Map();
    // Whether the screen is the focused one, and who listens for its focus
    // and blur events (navigationHooks' useFocusEffect does).
    let focused = true;
    const listeners = { focus: new Set(), blur: new Set() };
    const navigation = {
      setOptions: (o) => world.trace.push(['call', 'navigation.setOptions', [shown(o)]]),
      navigate: (r) => world.trace.push(['call', 'navigation.navigate', [r]]),
      popToTop: () => world.trace.push(['call', 'navigation.popToTop', []]),
      goBack: () => world.trace.push(['call', 'navigation.goBack', []]),
      replace: (r, params) => world.trace.push(['call', 'navigation.replace', [r, shown(params)]]),
      isFocused: () => focused,
      addListener: (event, fn) => {
        if (!listeners[event]) throw new Error(`the navigation stand-in has no ${event} event`);
        listeners[event].add(fn);
        return () => listeners[event].delete(fn);
      },
    };
    // The navigation a screen's hooks give (navigationHooks): the same object as the navigation prop.
    env.navigation = navigation;
    // The route's parameters, when the scenario gives a route (a screen opened with parameters).
    const props = scenario.route === undefined ? { navigation } : { navigation, route: scenario.route };
    let tree = null;
    /** Calls every component of the screen's files met in the tree, with hooks kept per place. */
    const expand = (node, path, effects) => {
      if (node === null || node === undefined || typeof node !== 'object') return node;
      if (Array.isArray(node)) return node.map((n, i) => expand(n, `${path}.${i}`, effects));
      if (typeof node.type === 'function') {
        const key = `${path}/${node.type.name}`;
        if (!children.has(key)) children.set(key, { hooks: [], cursor: 0, pendingEffects: [] });
        const inst = children.get(key);
        const out = env.React.renderInstance(inst, node.type, node.props);
        const expanded = expand(out, key, effects);
        effects.push(...inst.pendingEffects);
        return expanded;
      }
      if (node.props && 'children' in node.props) return { ...node, props: { ...node.props, children: expand(node.props.children, `${path}:${String(node.type)}`, effects) } };
      return node;
    };
    // Whether the screen is still open (an ['unmount'] step closes it).
    let open = true;
    env.unmount = () => {
      open = false;
      for (const inst of [root, ...children.values()]) {
        for (const slot of inst.hooks) {
          if (slot && typeof slot === 'object' && 'cleanup' in slot && typeof slot.cleanup === 'function') {
            const cleanup = slot.cleanup;
            slot.cleanup = undefined;
            cleanup();
          }
        }
      }
    };
    env.renderRoot = () => {
      if (!open) return;
      env.countRender();
      const out = env.React.renderInstance(root, Screen, props);
      const childEffects = [];
      tree = expand(out, 'root', childEffects);
      // React runs the effects of children before those of their parent.
      for (const run of [...childEffects, ...root.pendingEffects]) run();
    };
    const settle = async () => {
      let quiet = 0;
      for (let i = 0; i < 500 && quiet < 3; i += 1) {
        await new Promise((r) => setImmediate(r));
        quiet = env.isScheduled() ? 0 : quiet + 1;
      }
    };
    const view = (rendersBefore) => {
      const els = elementsOf(tree);
      world.trace.push(['view', {
        headers: els.filter((e) => e.type === 'Text' && e.props.accessibilityRole === 'header').map((e) => textOf(e)),
        buttons: els.filter((e) => e.type === 'Button').map((e) => (e.props.disabled ? `${e.props.title} (disabled)` : e.props.title)),
        renders: env.renders() - rendersBefore,
      }]);
      if (onView) onView(els);
    };
    // A render that throws (on mount, or on a later task after a set) ends the
    // scenario with an ['error', 'render: ...'] event; nothing after it is done.
    let renderError = null;
    env.renderFailed = (e) => {
      if (renderError === null) renderError = e;
      open = false;
    };
    const renderStopped = () => {
      if (renderError === null) return false;
      world.trace.push(['error', `render: ${renderError instanceof Error ? renderError.message : String(renderError)}`]);
      return true;
    };
    let before = env.renders();
    try {
      env.renderRoot();
    } catch (e) {
      env.renderFailed(e);
    }
    await settle();
    if (renderStopped()) return world.trace;
    view(before);
    for (const step of scenario.steps) {
      before = env.renders();
      const els = elementsOf(tree);
      const one = (what, list) => {
        if (list.length !== 1) throw new Error(`${what}: ${list.length} found`);
        return list[0];
      };
      try {
        if (step.world) Object.assign(world, structuredClone(step.world));
        if (step.press !== undefined) {
          world.trace.push(['press', step.press]);
          const b = one(`the button "${step.press}"`, els.filter((e) => e.type === 'Button' && e.props.title === step.press));
          if (b.props.disabled) world.trace.push(['disabled', step.press]);
          else b.props.onPress();
        } else if (step.type !== undefined) {
          world.trace.push(['type', step.type, step.text]);
          one(`the field "${step.type}"`, els.filter((e) => e.type === 'TextField' && e.props.field?.id === step.type)).props.onChangeText(step.text);
        } else if (step.toggle !== undefined) {
          world.trace.push(['toggle', step.toggle, step.value]);
          one(`the switch "${step.toggle}"`, els.filter((e) => e.type === 'Switch' && e.props.accessibilityLabel === step.toggle)).props.onValueChange(step.value);
        } else if (step.wallet !== undefined) {
          if (typeof env.changeWallet !== 'function') throw new Error("this table's stand-ins give no wallet context to change (env.changeWallet)");
          env.changeWallet(step.wallet);
        } else if (step.unmount === true) {
          world.trace.push(['unmount']);
          env.unmount();
        } else if (step.focus === true || step.focus === false) {
          world.trace.push(['focus', step.focus]);
          if (focused === step.focus) throw new Error(`the screen is already ${focused ? 'focused' : 'left'}`);
          focused = step.focus;
          for (const fn of [...listeners[step.focus ? 'focus' : 'blur']]) fn();
        } else if (!step.world) throw new Error(`a step of no known kind: ${JSON.stringify(step)}`);
      } catch (e) {
        world.trace.push(['error', e.message]);
        return world.trace;
      }
      await settle();
      if (renderStopped()) return world.trace;
      view(before);
    }
    return world.trace;
  } finally {
    process.off('unhandledRejection', unhandled);
  }
}

/**
 * A screen's flow trace, from its table:
 *
 *   appRoot       the folder the screen's paths are relative to (the app's
 *                 root unless given)
 *   screenFile    the screen's route file, compiled from source
 *   screenFolder  a folder whose every file is compiled from source too (a
 *                 path ending in "/"), or null
 *   component     the name of the screen's exported component function
 *   makeStandIns  (world, env) => { [module]: stand-in module }, keyed by a
 *                 package name ("react-native") or by the app-relative path a
 *                 relative import resolves to ("src/wallet/swap.ts"); it must
 *                 give "react" and "react/jsx-runtime" from env.React, and
 *                 may set env.changeWallet(changes) for a step that changes
 *                 the wallet's context (env.requestRender() renders again)
 *   defaults      the world's fields before a scenario's own (optional)
 *   files         texts by path that stand in for files (optional; a run's
 *                 overlay is laid over them)
 *   namespaceModules  the modules a screen file may import as a namespace
 *                 (`import * as X from '...'`), by the key of their stand-in
 *                 (optional): the stand-in is the namespace; a namespace
 *                 import of any other module is refused
 *
 * Returns { runScenario(scenario, { overlay, onView }), screenFilesLoaded(overlay), isScreenFile(rel), table }.
 */
export function flowTrace(table) {
  const t = { appRoot: APP_ROOT, screenFolder: null, defaults: {}, files: null, ...table };
  if (typeof t.appRoot !== 'string' || t.appRoot === '') throw new Error('flowTrace: appRoot must be a folder');
  if (typeof t.screenFile !== 'string' || !/\.tsx?$/.test(t.screenFile)) throw new Error('flowTrace: screenFile must be a .ts or .tsx path');
  if (t.screenFolder !== null && (typeof t.screenFolder !== 'string' || !t.screenFolder.endsWith('/'))) throw new Error('flowTrace: screenFolder must be a path ending in "/", or null');
  if (typeof t.component !== 'string' || t.component === '') throw new Error('flowTrace: component must name the exported component');
  if (typeof t.makeStandIns !== 'function') throw new Error('flowTrace: makeStandIns must be a function of (world, env)');
  return {
    table: t,
    runScenario: (scenario, options) => runScenarioOf(t, scenario, options),
    /** The files a run loads from the tree (the screen's own files), for the checks. */
    screenFilesLoaded: (overlay = null) => loadScreen(t, createWorld(t.defaults, {}), overlay).files,
    isScreenFile: (rel) => isScreenFileOf(t, rel),
  };
}

// ---------------------------------------------------------------------------
// React Navigation's screen hooks
// ---------------------------------------------------------------------------

/**
 * The stand-in of '@react-navigation/native' for a screen that reaches its
 * navigation through hooks, for one run (`env` is the run's, as a table's
 * makeStandIns receives it):
 *
 *   useNavigation()          the run's navigation object, the same one a
 *                            screen with props gets as its navigation prop
 *   useFocusEffect(effect)   React Navigation's own rule, as in
 *                            @react-navigation/core 7.22.1
 *                            src/useFocusEffect.tsx: an effect of the
 *                            screen's (so it runs after the render, in the
 *                            order of the screen's hooks) that depends on
 *                            `effect` and the navigation; it calls `effect`
 *                            when the screen is focused, again on a focus
 *                            event after a blur, runs the cleanup `effect`
 *                            returned on a blur, and on its own cleanup (a
 *                            new `effect`, or the screen closed)
 *
 * The focus and blur events are a scenario's focus steps (see the header).
 */
export function navigationHooks(env) {
  return {
    useNavigation: () => env.navigation,
    useFocusEffect(effect) {
      const navigation = env.navigation;
      env.React.react.useEffect(() => {
        let isFocused = false;
        let cleanup;
        const callback = () => {
          const destroy = effect();
          return destroy === undefined || typeof destroy === 'function' ? destroy : undefined;
        };
        if (navigation.isFocused()) {
          cleanup = callback();
          isFocused = true;
        }
        const unsubscribeFocus = navigation.addListener('focus', () => {
          if (isFocused) return;
          if (cleanup !== undefined) cleanup();
          cleanup = callback();
          isFocused = true;
        });
        const unsubscribeBlur = navigation.addListener('blur', () => {
          if (cleanup !== undefined) cleanup();
          cleanup = undefined;
          isFocused = false;
        });
        return () => {
          if (cleanup !== undefined) cleanup();
          unsubscribeFocus();
          unsubscribeBlur();
        };
      }, [effect, navigation]);
    },
  };
}

// ---------------------------------------------------------------------------
// The arguments a step passes to its effects
// ---------------------------------------------------------------------------

/** What `value` answers for a path that names no argument or no option. */
export const NOT_PASSED = Object.freeze({ notPassed: true });

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));

/** A value for a problem line: bigints as "<n>n", strings quoted, objects by their JSON. */
function describe(v) {
  if (v === NOT_PASSED) return 'nothing';
  if (typeof v === 'bigint') return `${v}n`;
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'function') return 'a function';
  try {
    const out = JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x));
    return out === undefined ? String(v) : out;
  } catch {
    return String(v);
  }
}

/**
 * A recorder of the arguments that a step passes to its effects, for fakes
 * that a check hands to a step.
 *
 *   const rec = recordArguments();
 *   const prepare = rec.effect('prepare', { names: ['url', 'owner', 'options'], answer: { prepared: true } });
 *   // ...the step calls prepare('https://a', '0xA', { amount: 5n })...
 *   rec.value('prepare', 'owner')            // '0xA', the first call's argument named owner
 *   rec.value('prepare', 'options.amount')   // 5n, an option inside an argument
 *   rec.value('prepare', '#0', 1)            // the second call's first argument, by position
 *   rec.problems([{ effect: 'prepare', at: 'owner', value: '0xA' }])  // [] or named lines
 *
 * An effect records its arguments as the step passed them (the values
 * themselves, so a check can compare an object by identity), then answers:
 * `answer` is a value, an Error (thrown, or rejected when the effect is
 * asynchronous) or a function of the arguments. An effect is asynchronous
 * unless `sync: true`. A path is the argument's name (from `names`, by
 * position) or `#<position>`, then the keys of the options inside it,
 * separated by dots (an array's items by their index). `entries()` lists
 * every value a step passed, down to the leaves of plain objects and arrays,
 * as { effect, call, at, value }, with `at` written by position.
 */
export function recordArguments() {
  const log = [];
  const namesOf = new Map();
  const counts = new Map();
  const callsOf = (effect) => log.filter((e) => e.effect === effect);
  const argumentAt = (effect, args, head) => {
    if (/^#\d+$/.test(head)) {
      const i = Number(head.slice(1));
      return i < args.length ? args[i] : NOT_PASSED;
    }
    const i = (namesOf.get(effect) ?? []).indexOf(head);
    return i >= 0 && i < args.length ? args[i] : NOT_PASSED;
  };
  const valueIn = (effect, args, at) => {
    const [head, ...keys] = String(at).split('.');
    let v = argumentAt(effect, args, head);
    for (const k of keys) {
      if (v === NOT_PASSED || v === null || typeof v !== 'object' || !Object.hasOwn(v, k)) return NOT_PASSED;
      v = v[k];
    }
    return v;
  };
  const rec = {
    /** A fake of the effect `name` that records its arguments and answers. */
    effect(name, { names = [], answer, sync = false } = {}) {
      if (typeof name !== 'string' || name === '') throw new Error('recordArguments: an effect needs a name');
      if (namesOf.has(name)) throw new Error(`recordArguments: the effect ${name} is made twice`);
      namesOf.set(name, names);
      const run = (args) => {
        const call = counts.get(name) ?? 0;
        counts.set(name, call + 1);
        log.push({ effect: name, call, args });
        if (answer instanceof Error) throw answer;
        return typeof answer === 'function' ? answer(...args) : answer;
      };
      return sync ? (...args) => run(args) : async (...args) => run(args);
    },
    /** Every call in order: { effect, call (0-based, per effect), args }. */
    get log() {
      return log.slice();
    },
    /** The effects' names in the order they were called. */
    names: () => log.map((e) => e.effect),
    /** The calls of one effect, in order. */
    calls: (effect) => callsOf(effect),
    /** The value a step passed at `at` in call `call` (0-based) of `effect`, or NOT_PASSED. */
    value(effect, at, call = 0) {
      const c = callsOf(effect)[call];
      return c ? valueIn(effect, c.args, at) : NOT_PASSED;
    },
    /** Every value passed, down to the leaves of plain objects and arrays: [{ effect, call, at, value }]. */
    entries() {
      const out = [];
      const walk = (base, v, at, seen) => {
        if ((isPlainObject(v) || Array.isArray(v)) && !seen.has(v)) {
          seen.add(v);
          const keys = Array.isArray(v) ? v.map((_x, i) => String(i)) : Object.keys(v);
          if (keys.length === 0) out.push({ ...base, at, value: v });
          for (const k of keys) walk(base, v[k], `${at}.${k}`, seen);
          seen.delete(v);
          return;
        }
        out.push({ ...base, at, value: v });
      };
      for (const c of log) c.args.forEach((a, i) => walk({ effect: c.effect, call: c.call }, a, `#${i}`, new Set()));
      return out;
    },
    /**
     * The expectations that do not hold, as named lines: each is
     * { effect, at, value, call = 0 } and holds when the value passed is
     * the same value (Object.is: an object by identity).
     */
    problems(expectations) {
      const out = [];
      for (const { effect, at, value, call = 0 } of expectations) {
        const where = `${effect}, call ${call + 1}, ${at}`;
        if (callsOf(effect).length <= call) {
          out.push(`${where}: expected ${describe(value)}, but ${effect} was called ${callsOf(effect).length} time(s)`);
          continue;
        }
        const got = rec.value(effect, at, call);
        if (got === NOT_PASSED) out.push(`${where}: expected ${describe(value)}, but no such argument was passed`);
        else if (!Object.is(got, value)) out.push(`${where}: expected ${describe(value)}, got ${describe(got)}`);
      }
      return out;
    },
  };
  return rec;
}

// ---------------------------------------------------------------------------
// Values a world must keep apart
// ---------------------------------------------------------------------------

/** How two values of a kind are compared: an address in any letter case, an endpoint without a trailing "/". */
const SAME_BY_KIND = {
  address: (v) => String(v).toLowerCase(),
  endpoint: (v) => String(v).toLowerCase().replace(/\/+$/, ''),
};

/**
 * The rule that a world keeps apart the values a step could pass in place of
 * one another. `groups` declares them by kind and role:
 *
 *   { address: { owner: '0xA…', spender: '0xB…' }, endpoint: { node: 'https://…' },
 *     amount: { sold: 25n, balance: 1000n }, chainId: { active: 'eip155:…' } }
 *
 * Every two roles of one kind must have different values: an address is
 * compared in any letter case, an endpoint without a trailing "/", any other
 * kind by its text (so 5n and 5 are the same amount). A role whose value is
 * null or undefined is absent from this world and skipped; a role whose value
 * is not a string, number or bigint is a problem. `alike` lists pairs that are
 * the same on purpose, as ['kind.role', 'kind.role', reason]; such a pair that
 * is not the same, names a role that is not declared or gives no reason is a
 * problem too, so the list cannot go stale (a listed pair with a role whose
 * value is absent from this world is not compared). Returns the problems as lines
 * (empty when the world keeps every pair apart).
 *
 * Why roles grouped by kind, rather than a list of pairs: any two values of
 * one kind can be swapped by a step that passes one where the other belongs,
 * so every pair of a kind needs different values. A list of pairs grows with
 * the square of the roles and misses the pair nobody thought of; a role
 * declared once under its kind gives every pair with the roles already there.
 * The names of the roles are the words of the problem line, so a failure
 * says which two arguments the world cannot tell apart.
 */
export function confusableProblems(groups, alike = []) {
  const out = [];
  const known = new Set();
  const declared = new Map();
  for (const [kind, roles] of Object.entries(groups ?? {})) {
    if (!isPlainObject(roles)) {
      out.push(`the kind ${kind} is not an object of roles`);
      continue;
    }
    const same = SAME_BY_KIND[kind] ?? ((v) => String(v));
    const present = [];
    for (const [role, value] of Object.entries(roles)) {
      known.add(`${kind}.${role}`);
      if (value === null || value === undefined) continue;
      if (!['string', 'number', 'bigint'].includes(typeof value)) {
        out.push(`${kind} ${role} is not a plain value: ${describe(value)}`);
        continue;
      }
      declared.set(`${kind}.${role}`, same(value));
      present.push([role, value, same(value)]);
    }
    for (let i = 0; i < present.length; i += 1) {
      for (let j = i + 1; j < present.length; j += 1) {
        const [ra, va, ka] = present[i];
        const [rb, , kb] = present[j];
        if (ka !== kb) continue;
        const listed = alike.some(([a, b]) => (a === `${kind}.${ra}` && b === `${kind}.${rb}`) || (a === `${kind}.${rb}` && b === `${kind}.${ra}`));
        if (!listed) out.push(`the same ${kind} for ${ra} and ${rb}: ${describe(va)}`);
      }
    }
  }
  for (const entry of alike) {
    const [a, b, reason] = entry;
    if (typeof reason !== 'string' || reason.trim() === '') out.push(`the pair ${a} and ${b} is listed as alike without a reason`);
    if (!known.has(a) || !known.has(b)) out.push(`the pair ${a} and ${b} is listed as alike, but ${known.has(a) ? b : a} is not a role of this world`);
    else if (!declared.has(a) || !declared.has(b)) continue;
    else if (declared.get(a) !== declared.get(b)) out.push(`the pair ${a} and ${b} is listed as alike, but their values differ`);
  }
  return out;
}

/**
 * The rule of confusableProblems applied to every world a table's scenarios
 * make: the table's defaults alone, then each scenario's world at its start
 * and after each step that changes it. `confusables(world)` gives the groups
 * for a world. A problem of the defaults is reported once (as "every
 * scenario"); a scenario reports only what its own world adds, as
 * "<scenario>, <where>: <problem>".
 */
export function scenarioConfusableProblems({ defaults = {}, confusables, alike = [] }, scenarios) {
  if (typeof confusables !== 'function') throw new Error('scenarioConfusableProblems: confusables must be a function of the world');
  const base = confusableProblems(confusables(createWorld(defaults, {})), alike);
  const out = base.map((p) => `every scenario: ${p}`);
  for (const [name, scenario] of Object.entries(scenarios)) {
    const world = createWorld(defaults, scenario.world);
    const points = [['at its start', structuredClone(world)]];
    (scenario.steps ?? []).forEach((step, i) => {
      if (!step.world) return;
      Object.assign(world, structuredClone(step.world));
      points.push([`after step ${i + 1}`, structuredClone(world)]);
    });
    for (const [where, w] of points) {
      for (const p of confusableProblems(confusables(w), alike)) if (!base.includes(p)) out.push(`${name}, ${where}: ${p}`);
    }
  }
  return out;
}
