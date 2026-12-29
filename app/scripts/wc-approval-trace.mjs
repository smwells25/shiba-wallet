// A helper for check-wc-approval.mjs (not a suite): the WalletConnect
// provider (src/wallet/WalletConnectContext.tsx), the host it draws through
// (src/components/WcSheetHost.tsx) and the approval sheet
// (src/components/WcApprovalSheet.tsx and the files of its folder) run
// together under Node, a scenario of a request on the sheet played on them,
// and everything they draw and do recorded as a trace.
//
// Node cannot render React Native, so the code of those files runs with
// everything around it replaced:
//
//   - Their source is compiled with the app's TypeScript: the provider, the
//     host, the sheet, every file under src/components/wc-approval-sheet/
//     and src/wallet/wc-approval.ts when they exist. Every other module they
//     load is the real module with the names that reach outside the phone
//     (the network, the stored records, the device prompt, the key) replaced
//     by stand-ins that record each call and answer from the scenario's
//     world, or, for the drawing pieces of other files (Button, WarningBox,
//     ConsentSwitchRow, BalanceChangePreview, ...), a stand-in element that
//     is drawn with its props. An import of a module or a name that is on
//     neither list is refused when the files are loaded, never guessed.
//   - React is a stand-in of its own (createTreeReact below), with React's
//     rules for a tree of components: hooks kept per component instance; an
//     instance is kept while an element of the same type is drawn at the same
//     place (the same key, or the same position among its siblings), and made
//     anew otherwise; a state set during an instance's own render renders it
//     again at once; a state set outside a render renders that instance and
//     everything below it again, batched, on a macrotask; at each commit the
//     cleanups of the instances that went away run first, then, for the
//     instances rendered, every cleanup of an effect whose dependencies
//     changed and then every such effect, children before their parent, in
//     hook order within an instance, layout effects at once and passive
//     effects on a later macrotask, before any next render.
//   - Time and chance are the stand-ins' own: Date.now is a fixed instant,
//     the sheet's timers (setTimeout and setInterval) run only when a step
//     says so, the approval clock ticks only when a step says so, and
//     crypto.getRandomValues fills with a fixed byte.
//
// The trace of a scenario holds, in order: every call into a stand-in, with
// its arguments; every effect run and cleanup, by its instance and its place
// among the instance's hooks; every instance that holds state, when it is
// made (with the kinds of its hooks) and when it goes away; at every commit
// that changes the drawing, the lines of the drawing that changed (the
// drawing has one line per drawn element and text, components being
// transparent, so a component that only passes its children on leaves no
// trace); the drawn elements made and removed at each commit, by name; and
// each step, with what it pressed or what it could not press.
//
// What the trace cannot show: React's own scheduling beyond the rules above,
// the native side, pixels, and the stand-ins' modules themselves (each is
// checked by its own suite).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

/** The files whose code runs: the provider, the host, the sheet and its folder, and the approval rule's module. */
export const PROVIDER_FILE = 'src/wallet/WalletConnectContext.tsx';
export const HOST_FILE = 'src/components/WcSheetHost.tsx';
export const SHEET_FILE = 'src/components/WcApprovalSheet.tsx';
export const SHEET_FOLDER = 'src/components/wc-approval-sheet/';
export const APPROVAL_RULE_FILE = 'src/wallet/wc-approval.ts';

const NOW_MS = Date.parse('2026-12-01T12:00:00Z');
const NOW_S = Math.floor(NOW_MS / 1000);

// ---------------------------------------------------------------------------
// Values as the trace shows them
// ---------------------------------------------------------------------------

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/** A value as plain data: functions by their stand-in name, bytes by length and start. */
function shown(v, depth = 0) {
  if (v === undefined) return '‹undefined›';
  if (v === null || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'bigint') return `${v}n`;
  if (v instanceof Uint8Array) return `‹${v.length} bytes 0x${hex(v.slice(0, 8))}›`;
  if (typeof v === 'function') return v.__name ? `ƒ:${v.__name}` : 'ƒ';
  if (v instanceof Error) return { error: v.message };
  if (typeof v === 'object' && typeof v.__tag === 'string') return `#${v.__tag}`;
  if (typeof v === 'object' && v.$$el === true) return `‹element ${typeNameOf(v.type)}›`;
  if (depth > 8) return '…';
  if (Array.isArray(v)) return v.map((x) => shown(x, depth + 1));
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shown(v[k], depth + 1)]));
}

// ---------------------------------------------------------------------------
// The React stand-in, for a tree of components
// ---------------------------------------------------------------------------

const HOST = Symbol('host');
const CTX_PROVIDER = Symbol('context provider');
const FRAGMENT = { __tag: 'Fragment', [Symbol.for('fragment')]: true };

/** A stand-in element: drawn as a line with its props, its children drawn below it. */
export function host(name) {
  const fn = function HostStandIn() {
    throw new Error(`the stand-in element ${name} was called as a function`);
  };
  fn[HOST] = name;
  fn.__name = name;
  return fn;
}

function typeNameOf(type) {
  if (type === FRAGMENT) return 'Fragment';
  if (type?.[HOST]) return type[HOST];
  if (type?.[CTX_PROVIDER]) return `${type[CTX_PROVIDER].__tag}.Provider`;
  return typeof type === 'function' ? 'component' : String(type);
}

function createTreeReact(push) {
  let current = null;
  let nextId = 0;
  let pass = 0;
  const dirty = new Set();
  let scheduled = false;
  let passiveQueue = null;
  let rendersAsked = 0;
  let root = null;
  let onCommit = () => {};
  // An error thrown by a render or an effect that runs on a macrotask of its own (not inside a step): kept, and
  // the run stops with it at the next settle.
  let failure = null;
  const guarded = (run) => () => {
    if (failure !== null) return;
    try {
      run();
    } catch (e) {
      failure = e instanceof Error ? e : new Error(String(e));
    }
  };

  const depsChanged = (a, b) => a === undefined || b === undefined || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));
  const hookOf = (kind, init) => {
    const inst = current;
    if (inst === null) throw new Error('a hook was called outside a render');
    const i = inst.cursor;
    inst.cursor += 1;
    inst.kinds.push(kind);
    if (!(i in inst.hooks)) inst.hooks[i] = { kind, ...init() };
    if (inst.hooks[i].kind !== kind) throw new Error(`hook ${i} was a ${inst.hooks[i].kind} and is now a ${kind}`);
    return [inst.hooks[i], i, inst];
  };
  const markDirty = (inst) => {
    if (!inst.mounted) return;
    dirty.add(inst);
    if (scheduled) return;
    scheduled = true;
    rendersAsked += 1;
    setImmediate(guarded(() => {
      scheduled = false;
      flush();
    }));
  };
  const effect = (kind) => (fn, deps) => {
    const [slot, i, inst] = hookOf(kind, () => ({ deps: undefined, cleanup: undefined, ran: false }));
    if (!slot.ran || deps === undefined || depsChanged(slot.deps, deps)) {
      (kind === 'useLayoutEffect' ? inst.layout : inst.passive).push({ slot, i, fn, deps });
    }
  };
  // A context is named by the constant it is given to (topLevelContextNames, marked when its file is loaded).
  const createContext = (defaultValue) => {
    const ctx = { __tag: 'an unnamed context', defaultValue };
    ctx.Provider = { [CTX_PROVIDER]: ctx };
    return ctx;
  };
  const isElement = (v) => v !== null && typeof v === 'object' && v.$$el === true;
  const childrenToArray = (children) => {
    const out = [];
    const walk = (c, prefix) => {
      if (c === null || c === undefined || typeof c === 'boolean') return;
      if (Array.isArray(c)) {
        c.forEach((x, i) => walk(x, `${prefix}${prefix ? ':' : '.'}${i}`));
        return;
      }
      if (isElement(c)) {
        out.push({ ...c, key: c.key !== null ? `.$${c.key}` : prefix });
        return;
      }
      out.push(c);
    };
    if (Array.isArray(children)) children.forEach((c, i) => walk(c, `.${i}`));
    else walk(children, '.0');
    return out;
  };
  const react = {
    createContext,
    Fragment: FRAGMENT,
    isValidElement: isElement,
    Children: { toArray: childrenToArray },
    useContext(ctx) {
      if (current === null) throw new Error('useContext was called outside a render');
      return current.ctx.has(ctx) ? current.ctx.get(ctx) : ctx.defaultValue;
    },
    useState(initial) {
      const [slot, , inst] = hookOf('useState', () => ({ value: typeof initial === 'function' ? initial() : initial }));
      if (!slot.set) {
        slot.set = (next) => {
          const value = typeof next === 'function' ? next(slot.value) : next;
          if (current === inst) {
            if (!Object.is(value, slot.value)) inst.renderAgain = true;
            slot.value = value;
            return;
          }
          if (current !== null) throw new Error('a state of another component was set during a render');
          if (Object.is(value, slot.value)) return;
          slot.value = value;
          markDirty(inst);
        };
      }
      return [slot.value, slot.set];
    },
    useRef(initial) {
      return hookOf('useRef', () => ({ current: initial }))[0];
    },
    useEffect: effect('useEffect'),
    useLayoutEffect: effect('useLayoutEffect'),
    useCallback(fn, deps) {
      const [slot] = hookOf('useCallback', () => ({ deps: undefined, value: undefined, ran: false }));
      if (!slot.ran || depsChanged(slot.deps, deps)) Object.assign(slot, { deps, value: fn, ran: true });
      return slot.value;
    },
    useMemo(make, deps) {
      const [slot] = hookOf('useMemo', () => ({ deps: undefined, value: undefined, ran: false }));
      if (!slot.ran || depsChanged(slot.deps, deps)) Object.assign(slot, { deps, value: make(), ran: true });
      return slot.value;
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      const [slot, i, inst] = hookOf('useSyncExternalStore', () => ({ subscribe: null, unsubscribe: null }));
      slot.getSnapshot = getSnapshot;
      slot.value = getSnapshot();
      if (slot.subscribe !== subscribe) {
        inst.passive.push({
          slot: { cleanup: slot.unsubscribe ?? undefined },
          i,
          deps: undefined,
          fn: () => {
            slot.subscribe = subscribe;
            const unsubscribe = subscribe(() => {
              if (!Object.is(slot.getSnapshot(), slot.value)) markDirty(inst);
            });
            slot.unsubscribe = unsubscribe;
            if (!Object.is(slot.getSnapshot(), slot.value)) markDirty(inst);
            return unsubscribe;
          },
          store: slot,
        });
      }
      return slot.value;
    },
  };
  react.default = react;
  const jsx = (type, props, key) => ({ $$el: true, type, props: props ?? {}, key: key === undefined || key === null ? null : String(key) });
  const jsxRuntime = { jsx, jsxs: jsx, Fragment: FRAGMENT };

  // -- reconciling ----------------------------------------------------------

  const toArray = (children) => (children === undefined ? [] : Array.isArray(children) ? children : [children]);
  const slotOf = (child, i) => (isElement(child) && child.key !== null ? `k:${child.key}` : `i:${i}`);
  const sameKind = (prev, child) => {
    if (!prev) return false;
    if (child === null || child === undefined || typeof child === 'boolean') return false;
    if (typeof child === 'string' || typeof child === 'number') return prev.k === 'text';
    if (Array.isArray(child)) return prev.k === 'list' && prev.array === true;
    if (!isElement(child)) return false;
    const t = child.type;
    if (t === FRAGMENT) return prev.k === 'list' && prev.array === false;
    if (t?.[HOST]) return prev.k === 'host' && prev.type === t;
    if (t?.[CTX_PROVIDER]) return prev.k === 'ctx' && prev.type === t;
    return prev.k === 'comp' && prev.type === t;
  };
  let made = [];
  let gone = [];
  let unmounted = [];
  const removeNode = (node) => {
    if (!node) return;
    if (node.k === 'host') gone.push(node.name);
    if (node.k === 'comp') {
      removeNode(node.kid);
      node.inst.mounted = false;
      unmounted.push(node.inst);
      return;
    }
    for (const kid of node.kids ?? []) removeNode(kid);
  };
  const reconcileList = (prevKids, children, ctx, parent) => {
    const prevBySlot = new Map((prevKids ?? []).map((n) => [n.slot, n]));
    const used = new Set();
    const kids = [];
    toArray(children).forEach((child, i) => {
      const slot = slotOf(child, i);
      const prev = prevBySlot.get(slot);
      const reuse = sameKind(prev, child) ? prev : null;
      if (reuse) used.add(prev);
      const node = reconcile(reuse, child, ctx, parent, slot);
      if (node) kids.push(node);
      else if (reuse) used.delete(prev);
    });
    for (const n of prevKids ?? []) if (!used.has(n) || !kids.includes(n)) if (!kids.includes(n)) removeNode(n);
    return kids;
  };
  const reconcile = (prev, child, ctx, parent, slot) => {
    if (child === null || child === undefined || typeof child === 'boolean') return null;
    if (typeof child === 'string' || typeof child === 'number') {
      if (prev) {
        prev.v = String(child);
        return prev;
      }
      return { k: 'text', slot, v: String(child) };
    }
    if (Array.isArray(child)) {
      const node = prev ?? { k: 'list', array: true, slot, kids: [] };
      node.kids = reconcileList(node.kids, child, ctx, parent);
      return node;
    }
    if (!isElement(child)) throw new Error(`cannot draw ${typeof child}: ${String(child).slice(0, 60)}`);
    const t = child.type;
    if (t === FRAGMENT) {
      const node = prev ?? { k: 'list', array: false, slot, kids: [] };
      node.key = child.key;
      node.kids = reconcileList(node.kids, child.props.children, ctx, parent);
      return node;
    }
    if (t?.[CTX_PROVIDER]) {
      const node = prev ?? { k: 'ctx', type: t, slot, kids: [] };
      node.value = child.props.value;
      const inner = new Map(ctx);
      inner.set(t[CTX_PROVIDER], child.props.value);
      node.kids = reconcileList(node.kids, child.props.children, inner, parent);
      return node;
    }
    if (t?.[HOST]) {
      const node = prev ?? { k: 'host', type: t, name: t[HOST], slot, kids: [] };
      if (!prev) made.push(node.name);
      node.key = child.key;
      const { children, ...props } = child.props;
      node.props = props;
      node.kids = reconcileList(node.kids, children, ctx, parent);
      return node;
    }
    if (typeof t !== 'function' || !t.__own) {
      throw new Error(`no stand-in for the element ${t?.name ?? String(t)}: a component of a file whose code does not run here`);
    }
    let node = prev;
    if (!node) {
      const inst = { id: null, type: t, hooks: [], cursor: 0, kinds: [], layout: [], passive: [], mounted: true, parent, renderedIn: -1 };
      node = { k: 'comp', type: t, slot, inst, kid: null };
      inst.node = node;
    }
    node.key = child.key;
    renderInstance(node.inst, child.props, ctx);
    return node;
  };
  const renderInstance = (inst, props, ctx) => {
    inst.props = props;
    inst.ctx = ctx;
    let out;
    for (let round = 0; ; round += 1) {
      if (round > 50) throw new Error('a component set its state during every render (more than 50 in a row)');
      inst.cursor = 0;
      inst.kinds = [];
      inst.layout = [];
      inst.passive = [];
      inst.renderAgain = false;
      const outer = current;
      current = inst;
      try {
        out = inst.type(props);
      } finally {
        current = outer;
      }
      if (!inst.renderAgain) break;
    }
    if (inst.id === null && inst.hooks.length > 0) {
      nextId += 1;
      inst.id = nextId;
      push(['made', inst.id, inst.kinds]);
    }
    if (inst.lastKinds !== undefined && JSON.stringify(inst.lastKinds) !== JSON.stringify(inst.kinds)) {
      throw new Error(`instance ${inst.id} called other hooks than before`);
    }
    inst.lastKinds = inst.kinds;
    inst.renderedIn = pass;
    dirty.delete(inst);
    inst.node.kid = reconcile(inst.node.kid && sameKind(inst.node.kid, out) ? inst.node.kid : (removeNode(inst.node.kid), null), out, ctx, inst, 'i:0');
  };

  // -- committing -----------------------------------------------------------

  const postOrder = (node, out) => {
    if (!node) return out;
    if (node.k === 'comp') {
      postOrder(node.kid, out);
      out.push(node.inst);
      return out;
    }
    for (const kid of node.kids ?? []) postOrder(kid, out);
    return out;
  };
  const preOrder = (node, out) => {
    if (!node) return out;
    if (node.k === 'comp') {
      out.push(node.inst);
      preOrder(node.kid, out);
      return out;
    }
    for (const kid of node.kids ?? []) preOrder(kid, out);
    return out;
  };
  const runCleanup = (inst, e, kind) => {
    if (typeof e.slot.cleanup === 'function') {
      push(['cleanup', kind, inst.id, e.i]);
      const c = e.slot.cleanup;
      e.slot.cleanup = undefined;
      c();
    }
  };
  const runEffect = (inst, e, kind) => {
    push(['effect', kind, inst.id, e.i]);
    const out = e.fn();
    if (e.store) {
      e.store.unsubscribe = typeof out === 'function' ? out : null;
      return;
    }
    e.slot.cleanup = typeof out === 'function' ? out : undefined;
    e.slot.deps = e.deps;
    e.slot.ran = true;
  };
  const unmountCleanups = (insts, kind) => {
    for (const inst of insts) {
      inst.hooks.forEach((slot, i) => {
        if (slot.kind === kind && typeof slot.cleanup === 'function') {
          push(['cleanup', kind === 'useLayoutEffect' ? 'layout' : 'passive', inst.id, i]);
          const c = slot.cleanup;
          slot.cleanup = undefined;
          c();
        }
        if (kind === 'useEffect' && slot.kind === 'useSyncExternalStore' && typeof slot.unsubscribe === 'function') {
          push(['cleanup', 'passive', inst.id, i]);
          const c = slot.unsubscribe;
          slot.unsubscribe = null;
          c();
        }
      });
    }
  };
  const flushPassive = () => {
    if (passiveQueue === null) return;
    const { insts, gone: goneInsts } = passiveQueue;
    passiveQueue = null;
    unmountCleanups(goneInsts, 'useEffect');
    for (const inst of insts) for (const e of inst.passiveNow) runCleanup(inst, e, 'passive');
    for (const inst of insts) for (const e of inst.passiveNow) runEffect(inst, e, 'passive');
  };
  const commit = () => {
    const rendered = postOrder(root, []).filter((inst) => inst.renderedIn === pass);
    const goneInsts = unmounted;
    unmounted = [];
    for (const inst of goneInsts) if (inst.id !== null) push(['gone', inst.id]);
    onCommit({ made, gone });
    made = [];
    gone = [];
    unmountCleanups(goneInsts, 'useLayoutEffect');
    for (const inst of rendered) for (const e of inst.layout) runCleanup(inst, e, 'layout');
    for (const inst of rendered) for (const e of inst.layout) runEffect(inst, e, 'layout');
    for (const inst of rendered) inst.passiveNow = inst.passive;
    const withPassive = rendered.filter((inst) => inst.passiveNow.length > 0);
    if (withPassive.length > 0 || goneInsts.length > 0) {
      passiveQueue = { insts: withPassive, gone: goneInsts };
      setImmediate(guarded(flushPassive));
    }
  };
  const flush = () => {
    flushPassive();
    if (dirty.size === 0) return;
    pass += 1;
    for (const inst of preOrder(root, [])) {
      if (!dirty.has(inst) || !inst.mounted || inst.renderedIn === pass) continue;
      renderInstance(inst, inst.props, inst.ctx);
    }
    dirty.clear();
    commit();
  };
  return {
    react,
    jsxRuntime,
    /** Draws `element` as the root (again, when it was drawn before), then commits. */
    render(element, commitHook) {
      onCommit = commitHook;
      flushPassive();
      pass += 1;
      root = reconcile(root && sameKind(root, element) ? root : null, element, new Map(), null, 'root');
      commit();
    },
    unmount() {
      flushPassive();
      removeNode(root);
      root = null;
      const goneInsts = unmounted;
      unmounted = [];
      for (const inst of goneInsts) if (inst.id !== null) push(['gone', inst.id]);
      unmountCleanups(goneInsts, 'useLayoutEffect');
      unmountCleanups(goneInsts, 'useEffect');
    },
    tree: () => root,
    busy: () => failure === null && (scheduled || passiveQueue !== null),
    failure: () => failure,
    rendersAsked: () => rendersAsked,
  };
}

// ---------------------------------------------------------------------------
// The drawing as lines
// ---------------------------------------------------------------------------

function drawnLines(root) {
  const lines = [];
  const walk = (node, depth) => {
    if (!node) return;
    const pad = '  '.repeat(depth);
    if (node.k === 'text') lines.push(`${pad}${JSON.stringify(node.v)}`);
    else if (node.k === 'host') {
      const props = shown(node.props);
      if (node.key !== null && node.key !== undefined) props['‹key›'] = node.key;
      lines.push(`${pad}<${node.name}> ${JSON.stringify(props)}`);
      for (const kid of node.kids) walk(kid, depth + 1);
    } else if (node.k === 'ctx') {
      lines.push(`${pad}<${typeNameOf(node.type)}> ${JSON.stringify(shown(node.value))}`);
      for (const kid of node.kids) walk(kid, depth + 1);
    } else if (node.k === 'comp') walk(node.kid, depth);
    else for (const kid of node.kids) walk(kid, depth);
  };
  walk(root, 0);
  return lines;
}

/** The lines of `b` that are not in `a` and those of `a` not in `b`, by a longest common subsequence. */
function lineDiff(a, b) {
  const n = a.length;
  const m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      i += 1;
      j += 1;
    } else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) {
      out.push(`+${j} ${b[j]}`);
      j += 1;
    } else {
      out.push(`-${i} ${a[i]}`);
      i += 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The world and the stand-ins
// ---------------------------------------------------------------------------

const appModuleCache = new Map();
async function realModule(appRoot, rel) {
  const key = `${appRoot}\0${rel}`;
  if (!appModuleCache.has(key)) appModuleCache.set(key, await import(pathToFileURL(join(appRoot, rel)).href));
  return appModuleCache.get(key);
}

/** The real modules the stand-ins are built on (their names that reach outside are replaced below). */
const REAL = {
  i18n: 'src/i18n/index.ts',
  a11y: 'src/a11y.ts',
  tokens: 'src/theme-tokens.ts',
  reach: 'src/wallet/approval-reach.ts',
  guard: 'src/wallet/pre-prompt-guard.ts',
  wc: 'src/wallet/walletconnect.ts',
  ext: 'src/wallet/wc-extensions.ts',
  sessions: 'src/wallet/sessions.ts',
  typed: 'src/wallet/typed-data-summary.ts',
  risk: 'src/wallet/risk.ts',
  send: 'src/wallet/send.ts',
  aa: 'src/wallet/aa.ts',
  balances: 'src/wallet/balances.ts',
  contacts: 'src/wallet/contacts.ts',
  sent: 'src/wallet/wc-sent.ts',
  watchOnly: 'src/wallet/watch-only.ts',
  accountIds: 'src/wallet/account-ids.ts',
  accounts: 'src/wallet/accounts.ts',
  delegation: 'src/wallet/delegation.ts',
};
async function realModules(appRoot) {
  const out = {};
  for (const [name, rel] of Object.entries(REAL)) out[name] = await realModule(appRoot, rel);
  return out;
}

/**
 * The stand-ins for one run, over the scenario's `world`, recording into
 * `push`. Returns the modules by import key and the environment the steps use.
 */
function makeStandIns(world, push, real, R) {
  const env = {
    world,
    backHandlers: [],
    clocks: [],
    timers: [],
    timerSeq: 0,
    alerts: [],
    deferred: new Map(),
    snapshotListeners: new Set(),
  };
  /** The answer the world gives to `name` for these arguments. */
  const answerOf = (name, args, fallback) => {
    const given = world.answers?.[name];
    let a;
    if (Array.isArray(given)) a = given.length > 1 ? given.shift() : given[0];
    else a = given;
    if (a === undefined) return typeof fallback === 'function' ? fallback(...args) : fallback;
    if (typeof a === 'function') return a(...args);
    return a;
  };
  const settle = (name, a) => {
    if (a && typeof a === 'object' && Object.hasOwn(a, 'throws')) {
      const e = new Error(a.throws);
      if (a.props) Object.assign(e, a.props);
      throw e;
    }
    if (a && typeof a === 'object' && Object.hasOwn(a, 'defer')) {
      let resolve;
      let reject;
      const p = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });
      env.deferred.set(a.defer, { resolve, reject, name });
      return p;
    }
    return a;
  };
  /** A function that records each call and answers from the world (or `fallback`). */
  const rec = (name, fallback = undefined) => {
    const fn = (...args) => {
      push(['call', name, args.map((x) => shown(x))]);
      return settle(name, answerOf(name, args, fallback));
    };
    fn.__name = name;
    return fn;
  };
  /** As rec, for a function that returns a promise. */
  const recAsync = (name, fallback = undefined) => {
    const fn = async (...args) => {
      push(['call', name, args.map((x) => shown(x))]);
      return settle(name, answerOf(name, args, fallback));
    };
    fn.__name = name;
    return fn;
  };
  const named = (name, value) => (typeof value === 'object' && value !== null ? Object.assign(value, { __tag: name }) : value);

  // React Native and the packages.
  const RN = {
    View: host('View'),
    Text: host('Text'),
    ActivityIndicator: host('ActivityIndicator'),
    StyleSheet: { create: (sheet) => sheet, hairlineWidth: 'hairline' },
    Platform: { OS: 'android', select: (choices) => `Platform.select(${JSON.stringify(choices)})` },
    AccessibilityInfo: {
      announceForAccessibility: rec('AccessibilityInfo.announceForAccessibility'),
      announceForAccessibilityWithOptions: rec('AccessibilityInfo.announceForAccessibilityWithOptions'),
      sendAccessibilityEvent: (ref, kind) => push(['call', 'AccessibilityInfo.sendAccessibilityEvent', [ref === null ? null : '‹the view›', kind]]),
    },
    BackHandler: {
      addEventListener(event, handler) {
        push(['call', 'BackHandler.addEventListener', [event]]);
        env.backHandlers.push(handler);
        return {
          remove: () => {
            push(['call', 'BackHandler.remove', [event]]);
            env.backHandlers = env.backHandlers.filter((h) => h !== handler);
          },
        };
      },
    },
    Keyboard: { dismiss: rec('Keyboard.dismiss') },
    Alert: {
      alert(title, message, buttons, options) {
        push(['call', 'Alert.alert', [title, message ?? null, (buttons ?? []).map((b) => b.text), shown(options ?? null)]]);
        env.alerts.push({ title, buttons: buttons ?? [] });
      },
    },
  };
  const packages = {
    'react-native': RN,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 34, left: 0, right: 0 }) },
    '@shiba-wallet/chains-evm': {
      classifyRecipient: recAsync('chains-evm.classifyRecipient', 'eoa'),
      toHex: (bytes) => `0x${hex(bytes)}`,
    },
  };

  // The theme: every colour is its own name.
  const THEME = new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? `theme.${key}` : undefined) });
  const I18N = real.i18n;
  const useI18n = () => ({ language: I18N.activeLanguage(), t: I18N.t, tx: I18N.tx, localize: I18N.localize });

  // The approval clock: ticks only when a step says so.
  const startApprovalClock = (onTick) => {
    push(['call', 'approval-clock.startApprovalClock', []]);
    const entry = { onTick, live: true };
    env.clocks.push(entry);
    return () => {
      push(['call', 'approval-clock.stop', []]);
      entry.live = false;
    };
  };

  // The pre-prompt guard of a confirm screen (components/PrePromptCheckNote.tsx usePrePromptGuard), on the real guard.
  const usePrePromptGuard = () => {
    const [guard] = R.react.useState(real.guard.createPrePromptGuard);
    const stage = R.react.useSyncExternalStore(guard.subscribe, guard.stage);
    return { guard, stage };
  };

  // The controller of the queue (wallet/wc-controller.ts), over the world's queue.
  const queue = world.queue ?? [];
  const snapshotOf = () => ({
    sessions: world.sessions ?? [],
    smartBindings: [],
    queue: [...queue],
    head: queue[0] ?? null,
    busyKey: env.busyKey ?? null,
    answerOutstanding: world.answerOutstanding === true,
    notices: env.notices ?? [],
  });
  env.snapshot = snapshotOf();
  env.notify = () => {
    env.snapshot = snapshotOf();
    for (const l of [...env.snapshotListeners]) l();
  };
  const ctl = (name, impl) => {
    const fn = (...args) => {
      push(['call', `controller.${name}`, args.map((x) => shown(x))]);
      return impl(...args);
    };
    fn.__name = `controller.${name}`;
    return fn;
  };
  const removeItem = (key) => {
    const i = queue.findIndex((q) => q.key === key);
    if (i >= 0) queue.splice(i, 1);
    if (env.busyKey === key) env.busyKey = null;
    env.notify();
  };
  const controller = {
    __tag: 'controller',
    attach: ctl('attach', () => () => push(['call', 'controller.detach', []])),
    refreshSessions: ctl('refreshSessions', () => undefined),
    setLocked: ctl('setLocked', () => undefined),
    subscribe: (listener) => {
      env.snapshotListeners.add(listener);
      return () => env.snapshotListeners.delete(listener);
    },
    getSnapshot: () => env.snapshot,
    canApprove: ctl('canApprove', (key) => answerOf('controller.canApprove', [key], true)),
    beginApproval: ctl('beginApproval', (key) => {
      const ok = answerOf('controller.beginApproval', [key], true);
      if (ok) {
        env.busyKey = key;
        env.notify();
      }
      return ok;
    }),
    approvalRecheck: ctl('approvalRecheck', (item) => settle('controller.approvalRecheck', answerOf('controller.approvalRecheck', [item], null))),
    release: ctl('release', (key) => {
      if (env.busyKey === key) {
        env.busyKey = null;
        env.notify();
      }
    }),
    decline: ctl('decline', async (key) => removeItem(key)),
    complete: ctl('complete', (key) => removeItem(key)),
    dappName: ctl('dappName', (topic) => (world.dappNames ?? {})[topic] ?? 'A dApp'),
    dappUrl: ctl('dappUrl', (topic) => (world.dappUrls ?? {})[topic] ?? ''),
    rememberSmartBinding: ctl('rememberSmartBinding', async () => undefined),
    dismissNotice: ctl('dismissNotice', () => undefined),
  };
  const recordedObject = (name) => new Proxy({ __tag: name }, {
    get(target, key) {
      if (typeof key !== 'string' || key === 'then') return undefined;
      if (key === '__tag') return target.__tag;
      if (key === 'subscribe') return () => () => undefined;
      return rec(`${name}.${key}`);
    },
  });
  const browser = recordedObject('browser bridge');
  const composite = recordedObject('composite client');
  function WcController(...args) {
    push(['call', 'wc-controller.new WcController', args.map((x) => shown(x))]);
    return controller;
  }
  function BrowserBridgeClient() {
    push(['call', 'browser-bridge.new BrowserBridgeClient', []]);
    return browser;
  }
  function CompositeWcClient() {
    push(['call', 'browser-bridge.new CompositeWcClient', []]);
    return composite;
  }

  // The wallet (WalletContext's useWallet), with signWith calling its function with a named signer.
  const signWith = async (chainId, address, fn) => {
    push(['call', 'wallet.signWith', [chainId, address]]);
    const refused = answerOf('wallet.signWith', [chainId, address], null);
    if (refused) throw new Error(refused);
    return fn(named('signer', {}));
  };
  signWith.__name = 'wallet.signWith';
  const accounts = world.accounts;
  const wallet = {
    status: world.status ?? 'ready',
    accounts: [{ chainId: real.send.EVM_CHAIN_ID, address: world.active.evmAddress }],
    signWith,
    accountForEvmAddress: (address) => accounts.find((a) => a.evmAddress.toLowerCase() === String(address).toLowerCase()) ?? null,
    activeAccount: world.active,
  };

  const spendingGate = {
    spendingGateForQuote: recAsync('spending.spendingGateForQuote', true),
    confirmSpendingCheck: recAsync('spending.confirmSpendingCheck', true),
  };
  const lock = { useAppLock: () => ({ locked: world.locked === true }) };
  const files = {
    // Drawing pieces of other files.
    'src/components/ScrollView.tsx': { ScrollView: host('ScrollView') },
    'src/components.tsx': {
      Button: host('Button'),
      ImportedKeyNotice: host('ImportedKeyNotice'),
      WarningBox: host('WarningBox'),
      WarningSpeechContext: Object.assign(R.react.createContext(false), { __tag: 'WarningSpeechContext' }),
    },
    'src/components/BalanceChangePreview.tsx': { BalanceChangePreview: host('BalanceChangePreview') },
    'src/components/AaDepositNote.tsx': { AaDepositNote: host('AaDepositNote') },
    'src/components/TransactionNoteField.tsx': {
      NOTE_VIEW_SCROLL_PROPS: { keyboardShouldPersistTaps: 'handled' },
      TransactionNoteField: host('TransactionNoteField'),
      dismissKeyboardThenClose: (close) => {
        push(['call', 'note.dismissKeyboardThenClose', []]);
        close();
      },
    },
    'src/components/SessionGrantViews.tsx': { GrantReview: host('GrantReview') },
    'src/components/RiskWarnings.tsx': { RiskWarnings: host('RiskWarnings') },
    'src/components/SpendingPolicyViews.tsx': { SpendingPolicyNotice: host('SpendingPolicyNotice'), ...spendingGate },
    'src/wallet/spending-gate.ts': spendingGate,
    'src/components/Contacts.tsx': { RecipientContactNotice: host('RecipientContactNotice') },
    'src/components/PrePromptCheckNote.tsx': { GasStandInNote: host('GasStandInNote'), PrePromptCheckNote: host('PrePromptCheckNote'), usePrePromptGuard },
    'src/components/ConnectedAppsNotice.tsx': { ConnectedAppsNotice: host('ConnectedAppsNotice') },
    'src/components/LockGate.tsx': lock,
    'src/wallet/app-lock-state.ts': lock,
    'src/i18n/T.tsx': { T: host('T') },
    'src/i18n/useI18n.ts': { useI18n },
    'src/i18n/index.ts': I18N,
    'src/theme.ts': { useTheme: () => THEME },
    'src/theme-tokens.ts': real.tokens,
    'src/a11y.ts': real.a11y,
    'src/ui/DetailRow.tsx': { DetailRow: host('DetailRow') },
    'src/ui/detail-row-looks.ts': { monoValueStyle: { __tag: 'monoValueStyle' } },
    'src/ui/NetworkBadge.tsx': { NetworkBadge: host('NetworkBadge') },
    'src/ui/network-badge-looks.ts': { networkBadgeLooks: { banner: { __tag: 'networkBadgeLooks.banner' }, compact: { __tag: 'networkBadgeLooks.compact' } } },
    'src/ui/ConsentSwitchRow.tsx': { ConsentSwitchRow: host('ConsentSwitchRow') },
    'src/ui/SimulationOverride.tsx': { SimulationOverride: host('SimulationOverride') },
    'src/ui/consent-switch-looks.ts': { consentSwitchLooks: { standard: { __tag: 'consentSwitchLooks.standard' } } },
    // The wallet's modules: real, with what reaches outside replaced.
    'src/config/networks.ts': { getEndpoint: recAsync('networks.getEndpoint', { url: 'https://node.example' }), withEndpoint: rec('networks.withEndpoint') },
    'src/wallet/balances.ts': real.balances,
    'src/wallet/PrefsContext.tsx': { usePrefs: () => ({ evmChain: world.evmChain, hideAmounts: world.hideAmounts === true }) },
    'src/wallet/tokens.ts': { listTokens: recAsync('tokens.listTokens', []) },
    'src/wallet/contacts.ts': { ...real.contacts, listContacts: recAsync('contacts.listContacts', []) },
    'src/wallet/approval-clock.ts': { startApprovalClock },
    'src/wallet/approval-reach.ts': real.reach,
    'src/wallet/typed-data-summary.ts': real.typed,
    'src/wallet/wc-extensions.ts': { ...real.ext, notifyWcEvent: rec('wc-extensions.notifyWcEvent') },
    'src/wallet/send.ts': { ...real.send, sendEvm: recAsync('send.sendEvm', { txid: `0x${'5e'.repeat(32)}` }) },
    'src/wallet/aa.ts': {
      ...real.aa,
      prepareAaCalls: recAsync('aa.prepareAaCalls'),
      checkAaQuoteBeforeApproval: recAsync('aa.checkAaQuoteBeforeApproval', undefined),
      createAaClientFromConfig: rec('aa.createAaClientFromConfig'),
      fetchUserOpReceipt: recAsync('aa.fetchUserOpReceipt'),
      getAaConfig: recAsync('aa.getAaConfig'),
      getAaConfigOrThrow: recAsync('aa.getAaConfigOrThrow'),
      isAaConfigured: rec('aa.isAaConfigured', true),
      resolveAaSender: recAsync('aa.resolveAaSender'),
      sendAa: recAsync('aa.sendAa', { userOpHash: `0x${'0a'.repeat(32)}` }),
      signHashAsSmartAccount: recAsync('aa.signHashAsSmartAccount', { signature: new Uint8Array([0x1c, 0x2c, 0x3c]) }),
      waitForAaReceipt: recAsync('aa.waitForAaReceipt', { summary: { txHash: `0x${'7b'.repeat(32)}`, success: true } }),
    },
    'src/wallet/simulation.ts': { simulationTransport: rec('simulation.simulationTransport', () => ({ __tag: 'transport' })) },
    'src/wallet/risk.ts': real.risk,
    'src/wallet/sessions.ts': {
      ...real.sessions,
      prepareSessionInstall: recAsync('sessions.prepareSessionInstall'),
      installSession: recAsync('sessions.installSession'),
      finalizeSessionInstall: recAsync('sessions.finalizeSessionInstall'),
    },
    'src/wallet/walletconnect.ts': {
      ...real.wc,
      quoteWcTransaction: recAsync('walletconnect.quoteWcTransaction'),
      requoteWcTransactionIfMoved: recAsync('walletconnect.requoteWcTransactionIfMoved', { moved: false }),
      approveProposal: recAsync('walletconnect.approveProposal', { approved: true }),
      disconnectWcSession: recAsync('walletconnect.disconnectWcSession'),
      findCallsRecord: recAsync('walletconnect.findCallsRecord', null),
      getWcProjectId: recAsync('walletconnect.getWcProjectId', null),
      getWcUsed: recAsync('walletconnect.getWcUsed', false),
      initWalletConnect: recAsync('walletconnect.initWalletConnect'),
      respondApproved: recAsync('walletconnect.respondApproved', undefined),
      respondRejected: recAsync('walletconnect.respondRejected', undefined),
      saveCallsRecord: recAsync('walletconnect.saveCallsRecord', undefined),
      setWcUsed: recAsync('walletconnect.setWcUsed', undefined),
      signDigest: rec('walletconnect.signDigest', `0x${'51'.repeat(65)}`),
    },
    'src/wallet/wc-controller.ts': { WcController },
    'src/wallet/wc-sent.ts': real.sent,
    'src/wallet/passkeys.ts': {
      passkeyRecordForAccount: recAsync('passkeys.passkeyRecordForAccount', null),
      makePasskeyAssert: rec('passkeys.makePasskeyAssert', () => ({ __tag: 'assert' })),
      signHashWithPasskey: recAsync('passkeys.signHashWithPasskey', new Uint8Array([0x9a, 0x9b])),
    },
    'src/wallet/passkey-native.ts': {
      passkeyGateNow: rec('passkey-native.passkeyGateNow', { ok: false, reason: 'No passkey support here.' }),
      loadPasskeyNative: recAsync('passkey-native.loadPasskeyNative', { gate: { ok: false, reason: 'No passkey support here.' }, native: null }),
    },
    'src/wallet/pre-prompt-guard.ts': {
      ...real.guard,
      afterDeviceApproval: async (step) => {
        push(['call', 'pre-prompt-guard.afterDeviceApproval', []]);
        step('approved');
      },
    },
    'src/wallet/store-keys.ts': { AsyncStorage: { __tag: 'AsyncStorage' } },
    'src/wallet/biometric.ts': { requireLocalAuth: recAsync('biometric.requireLocalAuth', { ok: true }) },
    'src/wallet/watch-only.ts': real.watchOnly,
    'src/wallet/account-ids.ts': real.accountIds,
    'src/wallet/WalletContext.tsx': { useWallet: () => wallet },
    'src/wallet/accounts.ts': real.accounts,
    'src/wallet/useDelegation.ts': { useAccountDelegation: () => ({ status: world.delegation ?? 'none' }) },
    'src/wallet/delegation.ts': real.delegation,
    'src/wallet/browser-bridge.ts': {
      BrowserBridgeClient,
      CompositeWcClient,
      createEndpointReadRpc: rec('browser-bridge.createEndpointReadRpc', () => ({ __tag: 'read rpc' })),
      isBrowserTopic: (topic) => String(topic).startsWith('browser:'),
    },
    'src/wallet/activity-sentences.ts': {
      ownedSmartAccountsOfOwner: recAsync('activity-sentences.ownedSmartAccountsOfOwner', []),
      readSimpleAccountAddress: recAsync('activity-sentences.readSimpleAccountAddress', null),
    },
  };
  // Timers of the files whose code runs: they fire only when a step says so.
  const timers = {
    setTimeout: (run, ms) => {
      env.timerSeq += 1;
      const id = env.timerSeq;
      push(['timer set', id, ms]);
      env.timers.push({ id, run, ms });
      return id;
    },
    clearTimeout: (id) => {
      if (env.timers.some((x) => x.id === id)) push(['timer cleared', id]);
      env.timers = env.timers.filter((x) => x.id !== id);
    },
  };
  return { modules: { ...packages, ...files }, env, timers };
}

// ---------------------------------------------------------------------------
// Loading the files whose code runs
// ---------------------------------------------------------------------------

function resolveRel(rel, spec, exists) {
  const base = posix.normalize(posix.join(posix.dirname(rel), spec));
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) if (exists(c)) return c;
  return null;
}

/** The value imports of a file: [{ spec, names }]. */
function valueImportsOf(rel, text) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  for (const st of sf.statements) {
    const isImport = ts.isImportDeclaration(st);
    const isReExport = ts.isExportDeclaration(st) && st.moduleSpecifier !== undefined;
    if (!isImport && !isReExport) continue;
    if (!ts.isStringLiteralLike(st.moduleSpecifier)) continue;
    if (isImport && st.importClause?.isTypeOnly) continue;
    if (isReExport && st.isTypeOnly) continue;
    const entry = { spec: st.moduleSpecifier.text, names: [] };
    const nb = isImport ? st.importClause?.namedBindings : st.exportClause;
    if (nb && (ts.isNamedImports(nb) || ts.isNamedExports(nb))) for (const el of nb.elements) if (!el.isTypeOnly) entry.names.push((el.propertyName ?? el.name).text);
    if (isImport && !st.importClause && !nb) continue;
    out.push(entry);
  }
  return out;
}

/** The files whose code runs, on the tree at `appRoot` (with `overlay` texts by path in place of files; null: no such file). */
export function traceFiles(appRoot, overlay = {}) {
  const has = (rel) => (Object.hasOwn(overlay, rel) ? overlay[rel] !== null : existsSync(join(appRoot, rel)));
  const out = [PROVIDER_FILE, HOST_FILE, SHEET_FILE];
  const dir = join(appRoot, SHEET_FOLDER);
  if (existsSync(dir)) for (const f of readdirSync(dir).sort()) if (/\.tsx?$/.test(f)) out.push(`${SHEET_FOLDER}${f}`);
  for (const rel of Object.keys(overlay).sort()) if (rel.startsWith(SHEET_FOLDER) && overlay[rel] !== null && !out.includes(rel)) out.push(rel);
  if (has(APPROVAL_RULE_FILE)) out.push(APPROVAL_RULE_FILE);
  return out.filter((rel) => has(rel));
}

const COMPILED = new Map();
function compiled(rel, text) {
  const key = `${rel}\0${text}`;
  if (!COMPILED.has(key)) {
    COMPILED.set(key, ts.transpileModule(text, {
      fileName: rel,
      reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }));
  }
  return COMPILED.get(key);
}

function loadFiles(appRoot, modules, timers, overlay) {
  const own = new Set(traceFiles(appRoot, overlay));
  const textOf = (rel) => (Object.hasOwn(overlay, rel) ? overlay[rel] : readFileSync(join(appRoot, rel), 'utf8'));
  const exists = (rel) => (Object.hasOwn(overlay, rel) ? overlay[rel] !== null : existsSync(join(appRoot, rel)) && statSync(join(appRoot, rel)).isFile());
  const keyOf = (rel, spec) => (spec.startsWith('.') ? resolveRel(rel, spec, exists) : spec);
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const text = textOf(rel);
    for (const imp of valueImportsOf(rel, text)) {
      const key = keyOf(rel, imp.spec);
      if (key === null) throw new Error(`${rel} imports ${imp.spec}, which does not resolve`);
      if (own.has(key) || key === 'react' || key === 'react/jsx-runtime') continue;
      const mod = modules[key];
      if (!mod) throw new Error(`no stand-in for the module ${key} (imported by ${rel})`);
      for (const name of imp.names) if (!(name in mod)) throw new Error(`the stand-in for ${key} has no ${name} (imported by ${rel})`);
    }
    const out = compiled(rel, text);
    const errors = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
    if (errors.length > 0) throw new Error(`${rel} does not compile: ${ts.flattenDiagnosticMessageText(errors[0].messageText, ' ')}`);
    const module = { exports: {} };
    cache.set(rel, module);
    const requireFrom = (spec) => {
      const key = keyOf(rel, spec);
      if (key !== null && own.has(key)) return load(key);
      const mod = modules[key];
      if (!mod) throw new Error(`no stand-in for the module ${spec} (required by ${rel})`);
      return mod.__esModule ? mod : { __esModule: true, default: mod.default ?? mod, ...mod };
    };
    // The functions these files declare at their top level are drawn by running
    // them when they are an element's type; every other function element is refused.
    const marks = [
      ...topLevelFunctionNames(rel, text).map((n) => `${n}.__own = true;`),
      ...topLevelContextNames(rel, text).map((n) => `${n}.__tag = ${JSON.stringify(n)};`),
    ].join('\n');
    new Function('require', 'module', 'exports', 'setTimeout', 'clearTimeout', `${out.outputText}\n${marks}`)(requireFrom, module, module.exports, timers.setTimeout, timers.clearTimeout);
    return module.exports;
  };
  const provider = load(PROVIDER_FILE);
  for (const rel of own) load(rel);
  return { provider, files: [...own] };
}

/** The names of the functions a file declares at its top level (function declarations, and consts given a function). */
function topLevelFunctionNames(rel, text) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) out.push(st.name.text);
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) out.push(d.name.text);
      }
    }
  }
  return out;
}

/** The names of the constants a file gives a context at its top level (createContext(...) or React.createContext(...)). */
function topLevelContextNames(rel, text) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) {
      const init = d.initializer;
      if (!ts.isIdentifier(d.name) || !init || !ts.isCallExpression(init)) continue;
      const callee = init.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
      if (name === 'createContext') out.push(d.name.text);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// A scenario
// ---------------------------------------------------------------------------

const turn = () => new Promise((resolve) => setImmediate(resolve));

/** The host nodes of the drawing, in order, with their props. */
function hostsOf(root) {
  const out = [];
  const walk = (node) => {
    if (!node) return;
    if (node.k === 'host') out.push(node);
    if (node.k === 'comp') walk(node.kid);
    else for (const kid of node.kids ?? []) walk(kid);
  };
  walk(root);
  return out;
}

/** Whether a host node's props hold every entry of `match` (other than `el`). */
function matches(node, match) {
  if (match.el && node.name !== match.el) return false;
  for (const [k, v] of Object.entries(match)) {
    if (k === 'el') continue;
    if (k === 'text') {
      const texts = [];
      const walk = (n) => {
        if (n.k === 'text') texts.push(n.v);
        for (const kid of n.kids ?? []) walk(kid);
        if (n.k === 'comp') walk(n.kid);
      };
      walk(node);
      if (!texts.join('').includes(v)) return false;
      continue;
    }
    if (k === 'titleHas') {
      if (typeof node.props.title !== 'string' || !node.props.title.includes(v)) return false;
      continue;
    }
    if (k === 'has') {
      if (typeof node.props[v] !== 'function') return false;
      continue;
    }
    if (node.props[k] !== v) return false;
  }
  return true;
}

/**
 * Runs one scenario on the tree at `appRoot` (with `overlay` texts in place
 * of files) and returns its trace. A scenario is { name, world, steps }.
 * `world()` gives the world: the queue of requests, the active account and
 * the answers of the stand-ins by name. Each step is one of:
 *   ['press', match]               the element matching `match` pressed (onPress);
 *   ['prop', match, prop, ...args] a function prop of that element called;
 *   ['fit']                        the sheet's content measured shorter than its view;
 *   ['measure', viewport, content] the sheet's scroll view measured;
 *   ['scroll', offset]             the sheet's content scrolled;
 *   ['tick', seconds]              the approval clock moves on by that many seconds;
 *   ['timers']                     the timers set so far fire;
 *   ['back']                       the hardware back button;
 *   ['alert', text]                the button `text` of the last alert pressed;
 *   ['resolve', tag, value]        a deferred answer of a stand-in given;
 *   ['reject', tag, message]       a deferred answer of a stand-in refused;
 *   ['redraw', label]              the provider drawn again with the same queue (a new snapshot);
 *   ['world', fn, label]           fn(world, env) changes the world, then the queue is told.
 */
export async function runScenario(appRoot, scenario, overlay = {}) {
  const real = await realModules(appRoot);
  const trace = [];
  const push = (e) => trace.push(e);
  const realNow = Date.now;
  const realRandom = globalThis.crypto.getRandomValues;
  const clock = { seconds: 0 };
  Date.now = () => NOW_MS + clock.seconds * 1000;
  globalThis.crypto.getRandomValues = (bytes) => bytes.fill(0x42);
  let world;
  try {
    world = scenario.world();
  } catch (e) {
    Date.now = realNow;
    globalThis.crypto.getRandomValues = realRandom;
    return [['run failed', `the world could not be made: ${e instanceof Error ? e.message : String(e)}`]];
  }
  // The language the scenario is played in (English unless it says otherwise), set back to English after it.
  const language = world.language ?? 'en';
  real.i18n.setActiveLanguage(language);
  const R = createTreeReact(push);
  const { modules, env, timers } = makeStandIns(world, push, real, R);
  modules.react = R.react;
  modules['react/jsx-runtime'] = R.jsxRuntime;
  const unhandled = (reason) => push(['unhandled rejection', reason instanceof Error ? reason.message : String(reason)]);
  process.on('unhandledRejection', unhandled);
  let lines = [];
  let commits = 0;
  const onCommit = ({ made, gone }) => {
    commits += 1;
    const now = drawnLines(R.tree());
    const counts = (names) => Object.fromEntries([...new Set(names)].sort().map((n) => [n, names.filter((x) => x === n).length]));
    if (made.length > 0 || gone.length > 0) push(['elements', { made: counts(made), gone: counts(gone) }]);
    if (JSON.stringify(now) !== JSON.stringify(lines)) push(['drawn', commits, lineDiff(lines, now)]);
    lines = now;
  };
  try {
    push(['load', language]);
    const { provider } = loadFiles(appRoot, modules, timers, overlay);
    if (typeof provider.WalletConnectProvider !== 'function') throw new Error(`${PROVIDER_FILE} exports no WalletConnectProvider`);
    const Screens = host('TheAppScreens');
    const element = R.jsxRuntime.jsx(provider.WalletConnectProvider, { children: R.jsxRuntime.jsx(Screens, {}) });
    push(['mount']);
    R.render(element, onCommit);
    const settle = async () => {
      let idle = 0;
      while (idle < 6) {
        await turn();
        if (R.failure() !== null) throw R.failure();
        idle = R.busy() ? 0 : idle + 1;
      }
    };
    await settle();
    const sheetScroll = () => hostsOf(R.tree()).filter((n) => n.name === 'ScrollView' && typeof n.props.onLayout === 'function');
    for (const step of scenario.steps ?? []) {
      const [kind, ...rest] = step;
      push(['step', kind, ...rest.filter((x) => typeof x !== 'function').map((x) => shown(x))]);
      if (kind === 'press' || kind === 'prop') {
        const [match, prop = 'onPress', ...args] = kind === 'press' ? [rest[0]] : rest;
        const found = hostsOf(R.tree()).filter((n) => matches(n, match));
        if (found.length !== 1) push(['not pressed', `${found.length} elements match`]);
        else if (kind === 'press' && found[0].props.disabled === true) push(['not pressed', 'disabled']);
        else if (typeof found[0].props[prop] !== 'function') push(['not pressed', `no ${prop}`]);
        else {
          const out = found[0].props[prop](...args);
          if (out && typeof out.then === 'function') await out.catch((e) => push(['threw', e.message]));
        }
      } else if (kind === 'fit' || kind === 'measure') {
        const [viewport, content] = kind === 'fit' ? [600, 400] : rest;
        const views = sheetScroll();
        if (views.length !== 1) push(['not measured', `${views.length} scroll views`]);
        else {
          views[0].props.onLayout({ nativeEvent: { layout: { height: viewport } } });
          sheetScroll()[0]?.props.onContentSizeChange(360, content);
        }
      } else if (kind === 'scroll') {
        const views = sheetScroll();
        if (views.length !== 1) push(['not scrolled', `${views.length} scroll views`]);
        else views[0].props.onScroll({ nativeEvent: { contentOffset: { y: rest[0] } } });
      } else if (kind === 'tick') {
        clock.seconds += rest[0];
        for (const c of env.clocks) if (c.live) c.onTick(Date.now());
      } else if (kind === 'timers') {
        const due = env.timers;
        env.timers = [];
        for (const t of due) {
          push(['timer fired', t.id]);
          t.run();
        }
      } else if (kind === 'back') {
        const handler = env.backHandlers.at(-1);
        push(['back handled', handler ? handler() : 'no handler']);
      } else if (kind === 'alert') {
        const last = env.alerts.at(-1);
        const button = last?.buttons.find((b) => b.text === rest[0]);
        if (!button) push(['not pressed', 'no such alert button']);
        else button.onPress?.();
      } else if (kind === 'resolve' || kind === 'reject') {
        const d = env.deferred.get(rest[0]);
        if (!d) push(['not given', 'no such deferred answer']);
        else {
          env.deferred.delete(rest[0]);
          if (kind === 'resolve') d.resolve(rest[1]);
          else d.reject(new Error(rest[1]));
        }
      } else if (kind === 'redraw') {
        env.notices = [...(env.notices ?? [])];
        env.notify();
      } else if (kind === 'world') {
        rest[0](world, env);
        env.notify();
      } else {
        throw new Error(`unknown step ${kind}`);
      }
      await settle();
    }
    push(['end', { commits, rendersAsked: R.rendersAsked(), timersLeft: env.timers.length }]);
    R.unmount();
  } catch (e) {
    push(['run failed', e instanceof Error ? e.message : String(e)]);
  } finally {
    real.i18n.setActiveLanguage('en');
    Date.now = realNow;
    globalThis.crypto.getRandomValues = realRandom;
    process.off('unhandledRejection', unhandled);
  }
  return trace;
}

/** A trace as lines of text: one event per line, the scenario's name first. */
export function traceLines(name, trace) {
  return [`## ${name}`, ...trace.map((e) => JSON.stringify(e))];
}

export { NOW_MS, NOW_S };
