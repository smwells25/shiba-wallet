// A helper for check-device-wrappers.mjs (not a suite): every call the app's
// files make to the clipboard package (expo-clipboard) and to the file-system
// package (expo-file-system), recorded under Node with recording stand-ins of
// the two packages.
//
// What it records, and how:
//
//   - The files: every file under src that imports one of the two packages,
//     or the wrapper that re-exports it (src/wallet/clipboard.ts,
//     src/wallet/file-system.ts). The list is IMPORTERS below; the suite
//     checks that it is complete.
//   - The units: each file is read with the TypeScript parser. A "device
//     name" is a binding imported from one of the two packages (or from its
//     wrapper), and any top-level declaration of the file, other than a
//     component, whose text uses a device name (for example the module-level
//     clipboard helper that clears a copied key, or the file's helper that
//     writes and shares a file). A unit is the innermost function that uses a
//     device name; when that function is a component (a top-level function
//     whose name starts with a capital letter), the unit is instead the
//     statement of the component's body that uses it. A unit is named by the
//     file and the names around it (the function, the variable, the
//     property, the element and its title, the call it is handed to), never
//     by a line number, so that the same unit has the same name before and
//     after a change that moves it.
//   - A run: the unit's own text is compiled with TypeScript and evaluated
//     with the file's top-level scope: the file's own top-level declarations
//     are evaluated from their text when first used, the two packages (or
//     their wrappers, loaded from their text with the package's stand-in) are
//     the recording stand-ins, src/wallet/subscriptions.ts is the app's own
//     module (it holds the clipboard helper that clears a copied key and the
//     sharing of the subscription key file), and every other name (a
//     component's state setters, its props, Alert, the string table's
//     functions) is a recording stand-in by its name, whose calls are
//     recorded with their arguments. A function unit is called with a
//     stand-in for each parameter. Timers are a recorded fake clock that is
//     run to its end after the unit settles. A rejection nobody handles is
//     recorded.
//   - The worlds: the clipboard answers or fails, the file system's directory
//     exists or not, and, for the files that use them, the platform (iOS or
//     Android), whether sharing is available or the share fails, and whether
//     the document picker returns a file or is cancelled. In each world, the
//     run is repeated with each device call in turn failing (an asynchronous
//     call rejects, a synchronous one throws), so that the handling of every
//     failure is recorded.
//
// The record is one row per unit and world: the events in order. The same
// row on two trees means the unit made the same calls, with the same
// arguments, in the same order, and handled their failures the same way.

import { readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

export const CLIPBOARD_PACKAGE = 'expo-clipboard';
export const FILE_SYSTEM_PACKAGE = 'expo-file-system';
/** The one file under src that imports each package. */
export const WRAPPER_OF = Object.freeze({
  [CLIPBOARD_PACKAGE]: 'src/wallet/clipboard.ts',
  [FILE_SYSTEM_PACKAGE]: 'src/wallet/file-system.ts',
});
/** The files that use either package, directly or through its wrapper. */
export const IMPORTERS = Object.freeze([
  'src/components/AccountsSection.tsx',
  'src/components/ImportedKeyReveal.tsx',
  'src/components/PaymentRequestViews.tsx',
  'src/components/RecordFileActions.tsx',
  'src/components/RecoveryViews.tsx',
  'src/components/SubscriptionKeyHandover.tsx',
  'src/screens/ImportKeyScreen.tsx',
  'src/screens/ProveOwnershipScreen.tsx',
  'src/screens/ReceiveScreen.tsx',
  'src/screens/RecordsBackupSection.tsx',
  'src/screens/SendScreen.tsx',
]);
/** App modules that are loaded as they are (with Node), not replaced by a stand-in. */
const REAL_MODULES = ['src/wallet/subscriptions.ts'];
/** The functions expo-clipboard 57.0.2 exports (build/Clipboard.d.ts). */
const CLIPBOARD_FUNCTIONS = ['getStringAsync', 'setStringAsync', 'hasStringAsync', 'getUrlAsync', 'setUrlAsync', 'hasUrlAsync',
  'getImageAsync', 'setImageAsync', 'hasImageAsync', 'addClipboardListener', 'removeClipboardListener'];
const CLIPBOARD_SYNC = new Set(['addClipboardListener', 'removeClipboardListener']);
/** What the stand-in clipboard holds when it is read. */
export const PASTED_TEXT = '  0xPASTED  ';
/** What a picked file holds when it is read. */
export const PICKED_FILE_TEXT = '{"picked":true}';
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];
/**
 * Globals that keep their real value inside a run (setTimeout and clearTimeout
 * are the run's fake clock). Every other free name is a recording stand-in.
 */
const REAL_GLOBALS = new Set(['undefined', 'NaN', 'Infinity', 'Object', 'Array', 'Promise', 'Error', 'TypeError', 'RangeError',
  'SyntaxError', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'JSON', 'Math', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Reflect',
  'RegExp', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent', 'decodeURIComponent', 'Uint8Array',
  'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']);
const SINGLE_FAILURE_LIMIT = 40;

// ---------------------------------------------------------------------------
// Reading a file.

function resolveIn(read, fromRel, spec) {
  if (!spec.startsWith('.')) return null;
  const base = posix.normalize(posix.join(posix.dirname(fromRel), spec));
  for (const suffix of RESOLVE_SUFFIXES) {
    if (read(`${base}${suffix}`) !== null && /\.tsx?$/.test(`${base}${suffix}`)) return `${base}${suffix}`;
  }
  return null;
}

/** Which package a module specifier gives: the package itself, its wrapper, or neither (null). */
function devicePackageOf(read, fromRel, spec) {
  if (spec === CLIPBOARD_PACKAGE || spec === FILE_SYSTEM_PACKAGE) return spec;
  const target = resolveIn(read, fromRel, spec);
  for (const [pkg, wrapper] of Object.entries(WRAPPER_OF)) if (target === wrapper) return pkg;
  return null;
}

function importsOf(sf) {
  const out = [];
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause) continue;
    const spec = st.moduleSpecifier.text;
    const clause = st.importClause;
    if (clause.isTypeOnly) continue;
    if (clause.name) out.push({ spec, local: clause.name.text, imported: 'default' });
    const nb = clause.namedBindings;
    if (nb && ts.isNamespaceImport(nb)) out.push({ spec, local: nb.name.text, imported: '*' });
    if (nb && ts.isNamedImports(nb)) {
      for (const el of nb.elements) {
        if (el.isTypeOnly) continue;
        out.push({ spec, local: el.name.text, imported: (el.propertyName ?? el.name).text });
      }
    }
  }
  return out;
}

const isFunctionLike = (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n)
  || ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n);

/** Whether an identifier is a use of a value (not a declaration's name, a property name or a type). */
function isValueUse(id) {
  const p = id.parent;
  if (!p) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if (ts.isQualifiedName(p)) return false;
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p)
    || ts.isClassDeclaration(p) || ts.isClassExpression(p) || ts.isMethodDeclaration(p) || ts.isPropertyAssignment(p)
    || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodSignature(p) || ts.isEnumMember(p)
    || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p) || ts.isTypeAliasDeclaration(p)
    || ts.isInterfaceDeclaration(p)) && p.name === id) return false;
  if (ts.isBindingElement(p) && (p.name === id || p.propertyName === id)) return false;
  if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p) || ts.isExportSpecifier(p)) return false;
  if (ts.isJsxAttribute(p) && p.name === id) return false;
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false;
  for (let a = p; a && !ts.isSourceFile(a); a = a.parent) {
    if (ts.isTypeNode(a) && !ts.isExpressionWithTypeArguments(a)) return false;
    if (ts.isStatement(a) || ts.isBlock(a)) break;
  }
  return true;
}

function valueUses(node, out = []) {
  const visit = (n) => {
    if (ts.isIdentifier(n) && isValueUse(n)) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

const COMPONENT_NAME = /^[A-Z]/;

/** The file's top-level declarations: name → { kind, node }. */
function topLevelOf(sf) {
  const out = new Map();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name && st.body) out.set(st.name.text, { kind: 'function', node: st });
    else if (ts.isClassDeclaration(st) && st.name) out.set(st.name.text, { kind: 'class', node: st });
    else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer) out.set(d.name.text, { kind: 'var', node: d });
      }
    }
  }
  return out;
}

const isComponentDecl = (name, decl) => COMPONENT_NAME.test(name) && (decl.kind === 'function'
  || (decl.kind === 'var' && (ts.isArrowFunction(decl.node.initializer) || ts.isFunctionExpression(decl.node.initializer))));

const squash = (s, max) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

/** The names around a unit, outermost first. */
function labelOf(sf, node) {
  const parts = [];
  for (let n = node, child = null; n && !ts.isSourceFile(n); child = n, n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isMethodDeclaration(n)) && n.name) parts.push(n.name.getText(sf));
    else if (ts.isVariableDeclaration(n)) parts.push(n.name.getText(sf));
    else if (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) parts.push(n.name.getText(sf));
    else if (ts.isJsxAttribute(n)) {
      const el = n.parent.parent;
      const title = el.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'title');
      const titleText = title && title.initializer ? ` title=${squash(title.initializer.getText(sf), 60)}` : '';
      parts.push(`<${el.tagName.getText(sf)}${titleText}> ${n.name.getText(sf)}`);
    } else if (ts.isCallExpression(n) && child && n.arguments.includes(child)) {
      parts.push(`${squash(n.expression.getText(sf), 40)}(…)`);
    } else if (ts.isReturnStatement(n)) parts.push('return');
  }
  return parts.reverse().join(' › ');
}

/**
 * The units of one file: [{ label, kind, node, text, params, names }]. kind is
 * 'function' (called with a stand-in per parameter) or 'statement' (a
 * statement of a component's body, evaluated; `names` are the names it
 * declares).
 */
export function unitsOfSource(rel, text, read) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  const imports = importsOf(sf);
  const device = new Set(imports.filter((i) => devicePackageOf(read, rel, i.spec)).map((i) => i.local));
  const top = topLevelOf(sf);
  const names = new Set(device);
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, decl] of top) {
      if (names.has(name) || isComponentDecl(name, decl)) continue;
      if (valueUses(decl.node).some((id) => names.has(id.text) && id.text !== name)) {
        names.add(name);
        changed = true;
      }
    }
  }
  const components = new Set([...top].filter(([name, decl]) => isComponentDecl(name, decl))
    .map(([, decl]) => (decl.kind === 'function' ? decl.node : decl.node.initializer)));
  const unitNodes = [];
  for (const id of valueUses(sf)) {
    if (!names.has(id.text)) continue;
    let unit = null;
    let kind = null;
    const path = [id];
    for (let n = id.parent; n; path.push(n), n = n.parent) {
      if (components.has(n)) {
        // The statement of the component's body that holds the use.
        const st = path.find((p) => p.parent === n.body && ts.isBlock(n.body));
        if (st && ts.isVariableStatement(st)) {
          unit = st;
          kind = 'statement';
        } else if (st && ts.isExpressionStatement(st)) {
          unit = st;
          kind = 'statement';
        } else {
          throw new Error(`${rel}: ${id.text} is used in the body of a component outside a statement this helper evaluates (${st ? ts.SyntaxKind[st.kind] : 'none'})`);
        }
        break;
      }
      if (isFunctionLike(n)) {
        unit = n;
        kind = 'function';
        break;
      }
      if (ts.isSourceFile(n)) break;
    }
    if (unit && !unitNodes.some((u) => u.node === unit)) unitNodes.push({ node: unit, kind });
  }
  unitNodes.sort((a, b) => a.node.getStart(sf) - b.node.getStart(sf));
  const seen = new Map();
  return unitNodes.map(({ node, kind }) => {
    let label = labelOf(sf, node) || '(top level)';
    if (kind === 'statement') label = `${label}${label ? ' › ' : ''}${squash(node.getText(sf), 50)}`;
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    if (n > 1) label = `${label} #${n}`;
    const params = kind === 'function' ? node.parameters.map((p, i) => (ts.isIdentifier(p.name) ? p.name.text : `arg${i}`)) : [];
    const declared = kind === 'statement' && ts.isVariableStatement(node)
      ? node.declarationList.declarations.filter((d) => ts.isIdentifier(d.name)).map((d) => d.name.text) : [];
    return { label, kind, node, text: node.getText(sf), params, names: declared };
  }).map((u, _i, all) => ({
    ...u,
    // Repeated labels are numbered in source order, the first one too.
    label: all.some((o) => o.label === `${u.label} #2`) ? `${u.label} #1` : u.label,
    file: rel,
    analysis: { sf, imports, top, device },
  }));
}

// ---------------------------------------------------------------------------
// Compiling.

const COMPILE = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.React, removeComments: true,
  alwaysStrict: false, verbatimModuleSyntax: false, isolatedModules: false,
};

function compileExpression(text) {
  const out = ts.transpileModule(`(${text});`, { compilerOptions: COMPILE, fileName: 'unit.tsx' }).outputText
    .replace(/export\s*\{\s*\};?/g, '').trim().replace(/;$/, '');
  // eslint-disable-next-line no-new-func
  return new Function('__scope', `with (__scope) { return ${out}; }`);
}

function compileStatement(text, names) {
  const out = ts.transpileModule(text, { compilerOptions: COMPILE, fileName: 'unit.tsx' }).outputText
    .replace(/export\s*\{\s*\};?/g, '').trim();
  // eslint-disable-next-line no-new-func
  return new Function('__scope', `with (__scope) { ${out}\n return { ${names.join(', ')} }; }`);
}

function declarationExpression(decl) {
  const text = decl.node.getText();
  if (decl.kind === 'var') return decl.node.initializer.getText();
  return text.replace(/^export\s+(default\s+)?/, '');
}

// ---------------------------------------------------------------------------
// A world: the recording, the stand-ins, the fake clock.

const PROXY_PATH = new WeakMap();
const FS_ID = new WeakMap();

function render(v, depth = 0) {
  if ((typeof v === 'function' || typeof v === 'object') && v !== null && PROXY_PATH.has(v)) return `‹${PROXY_PATH.get(v)}›`;
  if ((typeof v === 'function' || typeof v === 'object') && v !== null && FS_ID.has(v)) return FS_ID.get(v);
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'bigint') return `${v}n`;
  if (typeof v === 'symbol') return String(v);
  if (typeof v === 'function') return '[fn]';
  if (v instanceof Error) return `${v.name}(${JSON.stringify(v.message)})`;
  if (v instanceof Promise) return '[promise]';
  if (depth >= 3) return Array.isArray(v) ? '[…]' : '{…}';
  if (Array.isArray(v)) return `[${v.map((x) => render(x, depth + 1)).join(', ')}]`;
  return `{${Object.keys(v).map((k) => `${k}: ${render(v[k], depth + 1)}`).join(', ')}}`;
}

const renderArgs = (args) => args.map((a) => render(a)).join(', ');

class World {
  constructor(spec) {
    this.spec = spec;
    this.events = [];
    this.deviceCalls = 0;
    this.named = new Map();
    this.timers = [];
    this.timerSeq = 0;
    this.now = 0;
    this.fsSeq = { D: 0, F: 0 };
    this.quiet = 0;
  }

  event(text) {
    if (this.quiet === 0) this.events.push(text);
  }

  deviceEvent(text) {
    this.events.push(text);
  }

  /** A call of the clipboard or file system; fails when it is the world's failing call. */
  device(text, { async, ok }) {
    this.deviceCalls += 1;
    const failing = this.deviceCalls === this.spec.failAt;
    this.deviceEvent(`${text}${failing ? ' ✗' : ''}`);
    if (async) return failing ? Promise.reject(new Error('device call failed')) : Promise.resolve(typeof ok === 'function' ? ok() : ok);
    if (failing) throw new Error('device call failed');
    return typeof ok === 'function' ? ok() : ok;
  }

  /** A recording stand-in named `path`. */
  stand(path) {
    if (this.named.has(path)) return this.named.get(path);
    const world = this;
    const children = new Map();
    const short = (s) => (s.length > 80 ? `${s.slice(0, 79)}…` : s);
    const proxy = new Proxy(function standIn() {}, {
      get(_t, prop) {
        if (prop === 'then' || prop === 'toJSON' || prop === '$$typeof') return undefined;
        if (prop === Symbol.toPrimitive) return () => `‹${path}›`;
        if (prop === Symbol.iterator) return function* iterate() { yield world.stand(`${path}[0]`); yield world.stand(`${path}[1]`); };
        if (typeof prop === 'symbol') return undefined;
        if (prop === 'toString' || prop === 'valueOf') return () => `‹${path}›`;
        if (!children.has(prop)) children.set(prop, world.stand(`${path}.${prop}`));
        return children.get(prop);
      },
      set(_t, prop, value) {
        world.event(`‹${path}›.${String(prop)} = ${render(value)}`);
        return true;
      },
      apply(_t, _this, args) {
        world.event(`‹${path}›(${renderArgs(args)})`);
        return world.stand(short(`${path}(${renderArgs(args)})`));
      },
      construct(_t, args) {
        world.event(`new ‹${path}›(${renderArgs(args)})`);
        return world.stand(short(`new ${path}(${renderArgs(args)})`));
      },
    });
    PROXY_PATH.set(proxy, path);
    this.named.set(path, proxy);
    return proxy;
  }

  // The fake clock.
  setTimeout(fn, ms, ...args) {
    const id = `t${++this.timerSeq}`;
    const handle = { id };
    FS_ID.set(handle, id);
    this.timers.push({ id, at: this.now + (Number(ms) || 0), fn: () => fn(...args), handle });
    this.event(`timer ${id} set +${ms}`);
    return handle;
  }

  clearTimeout(handle) {
    const i = this.timers.findIndex((t) => t.handle === handle);
    if (i >= 0) {
      this.event(`timer ${this.timers[i].id} cleared`);
      this.timers.splice(i, 1);
    } else this.event(`clearTimeout(${render(handle)})`);
  }

  async advance(ms) {
    const until = this.now + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers[0];
      if (!next || next.at > until) break;
      this.timers.shift();
      this.now = next.at;
      this.event(`timer ${next.id} fired @${next.at}`);
      try {
        next.fn();
      } catch (e) {
        this.event(`timer ${next.id} threw ${render(e)}`);
      }
      await flush();
    }
    this.now = until;
  }

  async runOut() {
    for (let i = 0; i < 50 && this.timers.length > 0; i += 1) {
      this.timers.sort((a, b) => a.at - b.at);
      await this.advance(this.timers[0].at - this.now);
    }
  }
}

async function flush() {
  for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r));
}

function clipboardStandIn(world) {
  const ns = { __esModule: true };
  for (const name of CLIPBOARD_FUNCTIONS) {
    ns[name] = (...args) => world.device(`clipboard.${name}(${renderArgs(args)})`, {
      async: !CLIPBOARD_SYNC.has(name),
      ok: name === 'getStringAsync' ? PASTED_TEXT : name.startsWith('has') || name === 'setStringAsync' ? true : null,
    });
  }
  ns.isPasteButtonAvailable = false;
  return ns;
}

function fileSystemStandIn(world) {
  const pathOf = (args) => args.map((a) => (a && typeof a === 'object' && 'uri' in a ? a.uri : String(a))).join('/');
  const made = (kind, uri) => {
    world.fsSeq[kind] += 1;
    return `${kind}${world.fsSeq[kind]}`;
  };
  class Directory {
    constructor(...args) {
      const uri = pathOf(args);
      const id = made('D', uri);
      FS_ID.set(this, id);
      this.uri = uri;
      world.device(`fs.new Directory(${renderArgs(args)}) = ${id}`, { async: false, ok: null });
    }

    get exists() {
      world.deviceEvent(`fs.${FS_ID.get(this)}.exists → ${world.spec.exists}`);
      return world.spec.exists;
    }

    create(...args) {
      return world.device(`fs.${FS_ID.get(this)}.create(${renderArgs(args)})`, { async: false, ok: undefined });
    }

    list(...args) {
      const items = [];
      return world.device(`fs.${FS_ID.get(this)}.list(${renderArgs(args)})`, {
        async: false,
        ok: () => {
          for (const name of ['old-1', 'old-2']) items.push(File.leftover(`${this.uri}/${name}`));
          world.deviceEvent(`fs.${FS_ID.get(this)}.list gave ${items.map((f) => FS_ID.get(f)).join(', ')}`);
          return items;
        },
      });
    }

    delete(...args) {
      return world.device(`fs.${FS_ID.get(this)}.delete(${renderArgs(args)})`, { async: false, ok: undefined });
    }
  }
  class File {
    static leftover(uri) {
      const f = Object.create(File.prototype);
      const id = made('F', uri);
      FS_ID.set(f, id);
      f.uri = uri;
      return f;
    }

    constructor(...args) {
      const uri = pathOf(args);
      const id = made('F', uri);
      FS_ID.set(this, id);
      this.uri = uri;
      world.device(`fs.new File(${renderArgs(args)}) = ${id} (${uri})`, { async: false, ok: null });
    }

    get exists() {
      world.deviceEvent(`fs.${FS_ID.get(this)}.exists → ${world.spec.exists}`);
      return world.spec.exists;
    }

    create(...args) {
      return world.device(`fs.${FS_ID.get(this)}.create(${renderArgs(args)})`, { async: false, ok: undefined });
    }

    write(...args) {
      return world.device(`fs.${FS_ID.get(this)}.write(${renderArgs(args)})`, { async: false, ok: undefined });
    }

    text(...args) {
      return world.device(`fs.${FS_ID.get(this)}.text(${renderArgs(args)})`, { async: true, ok: PICKED_FILE_TEXT });
    }

    delete(...args) {
      return world.device(`fs.${FS_ID.get(this)}.delete(${renderArgs(args)})`, { async: false, ok: undefined });
    }
  }
  const cache = Object.create(Directory.prototype);
  FS_ID.set(cache, 'Paths.cache');
  cache.uri = 'file:///cache';
  const document = Object.create(Directory.prototype);
  FS_ID.set(document, 'Paths.document');
  document.uri = 'file:///document';
  return { __esModule: true, Directory, File, Paths: { cache, document } };
}

/** Stand-ins of the other packages a world sets: sharing, the document picker, the platform, React's store hook. */
function worldModules(world) {
  const sharing = {
    __esModule: true,
    isAvailableAsync: (...args) => {
      world.event(`sharing.isAvailableAsync(${renderArgs(args)})`);
      return Promise.resolve(world.spec.sharing !== 'unavailable');
    },
    shareAsync: (...args) => {
      world.event(`sharing.shareAsync(${renderArgs(args)})${world.spec.sharing === 'rejects' ? ' ✗' : ''}`);
      return world.spec.sharing === 'rejects' ? Promise.reject(new Error('share failed')) : Promise.resolve(undefined);
    },
  };
  const picker = {
    __esModule: true,
    getDocumentAsync: (...args) => {
      world.event(`picker.getDocumentAsync(${renderArgs(args)})`);
      return Promise.resolve(world.spec.picker === 'canceled'
        ? { canceled: true, assets: null }
        : { canceled: false, assets: [{ uri: 'file:///picked/chosen.json', name: 'chosen.json', size: 15, mimeType: 'application/json' }] });
    },
  };
  return {
    'expo-sharing': sharing,
    'expo-document-picker': picker,
    'react-native': { Platform: { OS: world.spec.os ?? 'ios' } },
    react: {
      useSyncExternalStore: (subscribe, getSnapshot) => {
        subscribe(() => world.event(`store told: ${render(getSnapshot())}`));
        const value = getSnapshot();
        world.event(`useSyncExternalStore → ${render(value)}`);
        return value;
      },
    },
  };
}

// ---------------------------------------------------------------------------
// The copied key's clearing, as a person meets it: the two views that copy a
// key (the imported key's reveal and the subscription key's hand-over), each
// in one scope, so that the module-level clipboard helper keeps its state
// from one step to the next. `copy` is the Copy button, `close` the view's
// effect cleanup (the view closing), `store` the statement that reads the
// helper's pending state for the "Copied ✓" mark (it also subscribes, so
// each change it is told of is recorded).

const KEY_VIEWS = [
  {
    file: 'src/components/ImportedKeyReveal.tsx',
    copy: "Copy pri",
    close: 'ImportedKeyReveal › useEffect(…) › return',
    store: 'ImportedKeyReveal › const copied',
    locals: { privateKey: '0xKEY' },
  },
  {
    file: 'src/components/SubscriptionKeyHandover.tsx',
    copy: "title={copied ? 'Copied ✓' : 'Copy'}> onPress",
    close: 'SubscriptionKeyHandoverActions › useEffect(…)',
    store: 'SubscriptionKeyHandoverActions › const copied',
    locals: { text: 'SUBSCRIPTION-KEY' },
  },
];

/** The scenarios: [name, failing call (0 for none), steps with 'copy', 'close', 'store' for the view's units]. */
export const KEY_SESSIONS = Object.freeze([
  ['copied, then 60 seconds pass', 0,
    [['store'], ['copy'], ['advance', 59_999], ['advance', 1], ['store'], ['close'], ['advance', 120_000]]],
  ['copied, then the view closes after 30 seconds', 0,
    [['store'], ['copy'], ['advance', 30_000], ['close'], ['store'], ['advance', 120_000]]],
  ['copied twice, 30 seconds apart', 0,
    [['store'], ['copy'], ['advance', 30_000], ['copy'], ['advance', 30_000], ['advance', 29_999], ['advance', 1], ['close']]],
  ['the copy fails', 1, [['store'], ['copy'], ['advance', 120_000], ['store'], ['close']]],
  ['the overwrite after 60 seconds fails', 2, [['store'], ['copy'], ['advance', 60_000], ['store'], ['close']]],
  ['the overwrite on closing fails', 2, [['store'], ['copy'], ['advance', 1_000], ['close'], ['store'], ['advance', 120_000]]],
  ['a second copy fails after a first one succeeded', 2,
    [['store'], ['copy'], ['advance', 1_000], ['copy'], ['advance', 120_000], ['store'], ['close'], ['store']]],
]);

export function keySessionSteps(view, steps) {
  return steps.map((step) => {
    if (step[0] === 'advance') return step;
    if (step[0] === 'copy') return ['call', view.copy, {}, 'keep timers'];
    if (step[0] === 'close') return ['call', view.close, {}, 'keep timers'];
    if (step[0] === 'store') return ['call', view.store, {}, 'keep timers'];
    throw new Error(`unknown step ${step[0]}`);
  });
}

export { KEY_VIEWS };

/**
 * A session's events cut down to what the clipboard sees, the clock and the
 * "Copied ✓" mark: each step as (copy), (close) or (store), the clipboard
 * calls, the timers, the clock, and what the mark's store reads and is told.
 */
export function keySessionOutline(events, view) {
  const out = [];
  for (const e of events) {
    const run = /^\(run (.*)\)$/.exec(e);
    if (run) {
      const label = run[1];
      out.push(label.includes(view.copy) ? '(copy)' : label.includes(view.store) ? '(store)' : label.includes(view.close) ? '(close)' : e);
    } else if (/^(clipboard\.|timer |\(clock|store told|useSyncExternalStore →|clearTimeout)/.test(e)) out.push(e);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Running a unit.

function unitNamed(units, rel, name) {
  const exact = units.filter((u) => u.label === name);
  const found = exact.length === 1 ? exact : units.filter((u) => u.label.includes(name));
  if (found.length !== 1) throw new Error(`${rel}: ${found.length} units named ${name}`);
  return found[0];
}

/**
 * A tree to trace: `root` is the app folder; `overlay` maps a path relative to
 * it to a text that replaces the file's (a mutant).
 */
export function createTracer({ root, overlay = {} }) {
  const read = (rel) => {
    if (Object.prototype.hasOwnProperty.call(overlay, rel)) return overlay[rel];
    const abs = join(root, rel);
    return statSync(abs, { throwIfNoEntry: false })?.isFile() ? readFileSync(abs, 'utf8') : null;
  };
  let realModules = null;
  const loadReal = async () => {
    if (realModules) return realModules;
    realModules = {};
    for (const rel of REAL_MODULES) realModules[rel] = await import(pathToFileURL(join(root, rel)).href);
    return realModules;
  };

  /** The wrapper's exports, loaded from its text with the package's stand-in as its only import. */
  const loadWrapper = (rel, pkg, standIn) => {
    const text = read(rel);
    const js = ts.transpileModule(text, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      fileName: rel,
    }).outputText;
    const module = { exports: {} };
    const require = (spec) => {
      if (spec === pkg) return standIn;
      throw new Error(`${rel} loads ${spec}`);
    };
    // eslint-disable-next-line no-new-func
    new Function('exports', 'require', 'module', js)(module.exports, require, module);
    return module.exports;
  };

  const unitsOf = (rel) => {
    const text = read(rel);
    if (text === null) throw new Error(`no file ${rel}`);
    return unitsOfSource(rel, text, read);
  };

  /** A scope for one file in one world. */
  const scopeFor = (analysis, rel, world, locals, real) => {
    const modules = worldModules(world);
    const standIns = { [CLIPBOARD_PACKAGE]: null, [FILE_SYSTEM_PACKAGE]: null };
    const packageValue = (pkg) => {
      if (!standIns[pkg]) standIns[pkg] = pkg === CLIPBOARD_PACKAGE ? clipboardStandIn(world) : fileSystemStandIn(world);
      return standIns[pkg];
    };
    const moduleCache = new Map();
    const moduleOf = (spec) => {
      if (moduleCache.has(spec)) return moduleCache.get(spec);
      let value = null;
      const pkg = devicePackageOf(read, rel, spec);
      if (pkg) {
        value = spec === pkg ? packageValue(pkg) : loadWrapper(resolveIn(read, rel, spec), pkg, packageValue(pkg));
      } else {
        const target = resolveIn(read, rel, spec);
        if (target && real[target]) value = real[target];
        else if (modules[spec]) value = modules[spec];
      }
      moduleCache.set(spec, value);
      return value;
    };
    const importValue = (imp) => {
      const mod = moduleOf(imp.spec);
      if (mod) {
        if (imp.imported === '*') return mod;
        if (imp.imported === 'default') return 'default' in mod ? mod.default : world.stand(imp.local);
        if (imp.imported in mod) return mod[imp.imported];
        const pkg = devicePackageOf(read, rel, imp.spec);
        if (pkg || REAL_MODULES.includes(resolveIn(read, rel, imp.spec))) return undefined;
      }
      return world.stand(imp.local);
    };
    const memo = new Map();
    const importByLocal = new Map(analysis.imports.map((i) => [i.local, i]));
    let scope = null;
    const handler = {
      has: (_t, name) => typeof name === 'string',
      get(_t, name) {
        if (typeof name !== 'string') return undefined;
        if (Object.prototype.hasOwnProperty.call(locals, name)) return locals[name];
        if (memo.has(name)) return memo.get(name);
        const decl = analysis.top.get(name);
        if (decl) {
          world.quiet += 1;
          try {
            const value = compileExpression(declarationExpression(decl))(scope);
            memo.set(name, value);
            return value;
          } finally {
            world.quiet -= 1;
          }
        }
        if (importByLocal.has(name)) {
          const value = importValue(importByLocal.get(name));
          memo.set(name, value);
          return value;
        }
        if (name === 'setTimeout') return (fn, ms, ...a) => world.setTimeout(fn, ms, ...a);
        if (name === 'clearTimeout') return (h) => world.clearTimeout(h);
        if (REAL_GLOBALS.has(name)) return globalThis[name];
        return world.stand(name);
      },
      set(_t, name, value) {
        memo.set(name, value);
        return true;
      },
    };
    scope = new Proxy(Object.create(null), handler);
    return scope;
  };

  /**
   * Runs the units of a file in the order `steps` gives, in one world and one
   * scope: ['call', label, args, 'keep timers'?] calls a unit (by its whole
   * label, or by a part of it that only one label has) and then runs the
   * clock to its end unless told to keep the timers; ['advance', ms] moves
   * the clock; ['note', text] adds a line. `locals` gives values to names
   * that are otherwise stand-ins (a component's props). Returns the events.
   */
  const runSteps = async (rel, spec, steps, { locals = {} } = {}) => {
    const real = await loadReal();
    const units = unitsOf(rel);
    const world = new World(spec);
    const scope = scopeFor(units[0]?.analysis ?? unitsOfSource(rel, read(rel), read)[0].analysis, rel, world, locals, real);
    const saved = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
    const unhandled = (reason) => world.event(`unhandled rejection ${render(reason)}`);
    process.on('unhandledRejection', unhandled);
    globalThis.setTimeout = (fn, ms, ...a) => world.setTimeout(fn, ms, ...a);
    globalThis.clearTimeout = (h) => world.clearTimeout(h);
    try {
      for (const step of steps) {
        if (step[0] === 'advance') {
          world.event(`(clock +${step[1]})`);
          await world.advance(step[1]);
          continue;
        }
        if (step[0] === 'note') {
          world.event(`(${step[1]})`);
          continue;
        }
        const unit = unitNamed(units, rel, step[1]);
        world.event(`(run ${unit.label})`);
        const keepTimers = step[3] === 'keep timers';
        await runOne(unit, scope, world, step[2] ?? {}, keepTimers);
        if (!keepTimers) await world.runOut();
      }
    } finally {
      await flush();
      process.off('unhandledRejection', unhandled);
      globalThis.setTimeout = saved.setTimeout;
      globalThis.clearTimeout = saved.clearTimeout;
    }
    return world.events;
  };

  const runOne = async (unit, scope, world, args, keepTimers = false) => {
    let value;
    try {
      if (unit.kind === 'statement') {
        value = compileStatement(unit.text, unit.names)(scope);
      } else {
        const fn = compileExpression(unit.text.replace(/^export\s+(default\s+)?/, ''))(scope);
        const params = unit.params.map((p) => (Object.prototype.hasOwnProperty.call(args, p) ? args[p] : world.stand(`arg:${p}`)));
        value = fn(...params);
      }
    } catch (e) {
      world.event(`→ threw ${render(e)}`);
      await flush();
      return;
    }
    if (value instanceof Promise) {
      value.then((v) => world.event(`→ resolved ${render(v)}`), (e) => world.event(`→ rejected ${render(e)}`));
      for (let i = 0; i < 10; i += 1) {
        await flush();
        if (keepTimers || world.timers.length === 0) break;
        await world.runOut();
      }
    } else {
      world.event(`→ returned ${render(value)}`);
      await flush();
    }
  };

  /**
   * The worlds a unit is traced in (without the failing call): a choice is
   * widened only when the unit, or a top-level declaration of its file that
   * it uses (followed through), uses the binding the choice is about (for
   * the directory that exists or not: reads `.exists`).
   */
  const worldsOf = (unit) => {
    const { analysis } = unit;
    const used = new Set();
    let readsExists = false;
    const follow = (node) => {
      if (/\.exists\b/.test(node.getText())) readsExists = true;
      for (const id of valueUses(node)) {
        if (used.has(id.text)) continue;
        used.add(id.text);
        const decl = analysis.top.get(id.text);
        if (decl) follow(decl.node);
      }
    };
    follow(unit.node);
    const bindingOf = (test) => analysis.imports.some((i) => test(i) && used.has(i.local));
    const usesFs = bindingOf((i) => devicePackageOf(read, unit.file, i.spec) === FILE_SYSTEM_PACKAGE);
    let worlds = [{}];
    const widen = (key, values) => {
      worlds = worlds.flatMap((w) => values.map((v) => ({ ...w, [key]: v })));
    };
    if (bindingOf((i) => i.spec === 'react-native' && i.imported === 'Platform')) widen('os', ['ios', 'android']);
    if (bindingOf((i) => i.spec === 'expo-sharing')) widen('sharing', ['ok', 'unavailable', 'rejects']);
    if (bindingOf((i) => i.spec === 'expo-document-picker')) widen('picker', ['picked', 'canceled']);
    if (usesFs && readsExists) widen('exists', [false, true]);
    return worlds;
  };

  const worldName = (spec) => Object.entries(spec).map(([k, v]) => `${k}=${v}`).join(' ');

  /**
   * Every unit of the file in every world, and again with each device call in
   * turn failing: [{ file, unit, world, events }].
   */
  const traceFile = async (rel) => {
    const rows = [];
    for (const unit of unitsOf(rel)) {
      for (const base of worldsOf(unit)) {
        const okSpec = { ...base, failAt: 0 };
        const okEvents = await runSteps(rel, okSpec, [['call', unit.label]]);
        rows.push({ file: rel, unit: unit.label, world: worldName({ ...base, fail: 'none' }), events: okEvents.slice(1) });
        const calls = okEvents.filter((e) => /^(clipboard|fs)\.(?!.*\.exists →)(?!.*list gave)/.test(e)).length;
        for (let k = 1; k <= Math.min(calls, SINGLE_FAILURE_LIMIT); k += 1) {
          const events = await runSteps(rel, { ...base, failAt: k }, [['call', unit.label]]);
          rows.push({ file: rel, unit: unit.label, world: worldName({ ...base, fail: k }), events: events.slice(1) });
        }
      }
    }
    return rows;
  };

  /** Every key session on both views: rows like traceFile's, the unit being 'session: <name>'. */
  const traceSessions = async () => {
    const rows = [];
    for (const view of KEY_VIEWS) {
      for (const [name, failAt, steps] of KEY_SESSIONS) {
        let events;
        try {
          events = await runSteps(view.file, { failAt, exists: false }, keySessionSteps(view, steps), { locals: view.locals });
        } catch (e) {
          // A view whose units are no longer what the session names (one was
          // removed or renamed) is a change of the record, not a crash.
          events = [`the session could not run: ${e && e.message}`];
        }
        rows.push({ file: view.file, unit: `session: ${name}`, world: `fail=${failAt === 0 ? 'none' : failAt}`, events });
      }
    }
    return rows;
  };

  /** The packages the file imports, itself or through a wrapper. */
  const packagesOf = (rel) => {
    const sf = ts.createSourceFile(rel, read(rel), ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
    return [...new Set(importsOf(sf).map((i) => devicePackageOf(read, rel, i.spec)).filter(Boolean))].sort();
  };

  return { read, unitsOf, runSteps, traceFile, traceSessions, packagesOf, worldsOf, loadWrapper, clipboardStandIn, fileSystemStandIn };
}

/** One row of the record as a line of tab-separated text. */
export function rowLine(row) {
  const clean = (s) => String(s).replace(/[\t\n\r]/g, ' ');
  return [row.file, row.unit, row.world, row.events.map(clean).join(' ¦ ')].map(clean).join('\t');
}
