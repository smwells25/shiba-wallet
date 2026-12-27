// Entirely OFFLINE: the self-test of scripts/source-query.mjs, the helper that
// lets a check ask about the app's source by structure instead of by exact
// text.
//
// Every check here runs against small source texts written below (an
// in-memory tree: a screen, a few wallet modules, a barrel file), never
// against the app's own files, so the suite says what the helper does and not
// what the app holds. The fixtures plant the situations the helper exists
// for: a forbidden call moved out of a handler into a helper file and then
// into a second one (reach must still find it, and say by which path), the
// same handler without it (it must not), a missing entry (it must throw), a
// JSX element written with its props reordered and reformatted (the query
// must see the same attributes), and a handler wrapped in useCallback.
//
// A second tree (BLIND) plants every kind of place reach cannot follow (a
// package import, a parameter, a hook result, a member of an unknown object, a
// built-in, a computed callee, a dynamic import, an object passed as a value,
// a lost destructured property, a class method called through `this`), and
// checks that each is listed with its reason and binding, that the shared rule
// cannotHide leaves out only what it says, that reachAudit reports a name
// added to or gone from a reviewed list, and that the other helpers
// (reachModule, importClosure, dynamicLoads, scriptsNotScanned, namesIn,
// usesOf, withCallInjected, movedCallMutants) answer as documented.
//
// Then the helper itself is mutated: each mutant is a copy of
// source-query.mjs with one rule broken, imported from a scratch folder that
// is removed on exit, and the same checks are run against it silently; a
// mutant is caught when at least one of them fails or throws.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-source-query.mjs

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, failed, passed } from './harness.mjs';
import * as real from './source-query.mjs';

// ---------------------------------------------------------------------------
// The fixture tree
// ---------------------------------------------------------------------------

const PAY = `import React, { useCallback, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import type { Quote } from '../wallet/types';
import { prepare, finish as finalize } from '../wallet/flow';
import * as audit from '../wallet/audit';
import record from '../wallet/record';
import { vault } from '../wallet/vault';
import { formatAmount } from 'some-package';
import { requireLocalAuth as askDevice } from 'device-auth';
import { gone } from '../wallet/gone';
import { T } from '../i18n/T';

export function PayScreen({ theme }: { theme: unknown }) {
  const [on, setOn] = useState(false);
  const onPay = useCallback(async () => {
    const quote: Quote = prepare(1);
    await finalize(quote);
  }, []);
  const onPreview = async () => {
    formatAmount(outer(inner(1)));
    audit.note('preview');
  };
  const onRecord = () => record();
  const onPeek = () => vault.read();
  const onDefer = () => schedule(signLater);
  const onLost = () => gone();
  const onAsk = () => askDevice();
  function signLater() {
    return local();
  }
  return (
    <View>
      <Switch
        value={on}
        {...colors( theme )}
        onValueChange={setOn}
        accessibilityLabel={ t(
          'label',
        ) }
      />
      <Switch {...colors(theme)} accessibilityLabel={t('label')} onValueChange={setOn} value={on} />
      <Switch value={!on} />
      <Button disabled title="Go" onPress={() => onPay(a ||
        b)} />
      <View style={styles.row}>
        <Text>
          <T>Visible   words</T>
        </Text>
      </View>
      {[1, 2].map((n) => (
        <Row key={n} />
      ))}
    </View>
  );
}

function local() {
  return 0;
}
`;

const FLOW = `import { signWith } from './keys';

export function prepare(n: number) {
  return helper(n);
}
function helper(n: number) {
  return n + 1;
}
export const finish = async (q: number) => {
  await submit(q);
};
const submit = async (q: number) => {
  signWith(q);
};
export function ping(n: number): number {
  return pong(n);
}
function pong(n: number): number {
  return ping(n);
}
`;

const KEYS = `export function signWith(x: number) {
  return importedKeyVault.read(x);
}
export const importedKeyVault = { read: (x: number) => x };
`;

const TWO = `import { signWith } from '../wallet/keys';
import { sign } from '../wallet';
import { signWith as sw } from '../wallet/keys';

function A() {
  const go = () => safe();
  const onSave = () => go();
  return onSave;
}
function B() {
  const go = () => signWith(2);
  const onSave = () => go();
  return onSave;
}
export const onBarrel = () => sign(1);
export const onAlias = () => sw(1);
export const onRecursive = () => again();
function again(): void {
  again();
}
function safe() {}
`;

const FILES = {
  'src/screens/Pay.tsx': PAY,
  'src/screens/Two.tsx': TWO,
  'src/wallet/flow.ts': FLOW,
  'src/wallet/keys.ts': KEYS,
  'src/wallet/audit.ts': `export function note(s: string) {\n  return s;\n}\n`,
  'src/wallet/record.ts': `export default function record() {\n  return logOnly();\n}\nfunction logOnly() {}\n`,
  'src/wallet/vault.ts': `export const vault = {\n  read: () => secretRead(),\n  write() {},\n};\nfunction secretRead() {}\n`,
  'src/wallet/index.ts': `export { signWith as sign } from './keys';\nexport * from './audit';\n`,
  'src/wallet/types.d.ts': `export type Quote = number;\n`,
  'src/i18n/T.tsx': `export function T({ children }: { children: string }) {\n  return children;\n}\n`,
  'scripts/other.ts': `export const x = 1;\n`,
};

// A second tree for what reach() does NOT follow, the rule by which a check
// leaves a place out of its list, the audit, and the module queries.
const BLIND = `import React, { useState } from 'react';
import { formatAmount } from 'some-package';
import { useRunner } from '../wallet/runner';
import { vault } from '../wallet/vault';
import * as audit from '../wallet/audit';
import { gone } from '../wallet/gone';
import { Engine } from '../wallet/engine';
import type { Api } from '../wallet/types';

export function Blind() {
  const [on, setOn] = useState(false);
  const { run: go } = useRunner();
  const onPkg = () => formatAmount(1);
  const onParam = (cb: () => void) => cb();
  const onHook = () => go();
  const onToggle = () => setOn(!on);
  const onMember = (api: Api) => api.send();
  const onBuiltin = (s: string) => JSON.parse(s).items.map((x: number) => x);
  const onFetch = () => fetch('https://example.invalid');
  const onComputed = (fns: Array<() => void>) => fns[0]();
  const onLazy = () => import('../wallet/lazy');
  const onLazyPkg = () => import('lazy-package');
  const onNow = () => (async () => audit.note('now'))();
  const onObject = () => hand(vault);
  const onNamespace = () => hand(audit);
  const onLost = () => gone();
  const onClass = () => new Engine().start();
  const onGlobal = () => (globalThis as any).ctoGate?.ask();
  const onGlobalElement = () => globalThis['ctoGate'].ask();
  const onWindow = () => window.ctoGate.ask();
  const onGlobalAlias = () => {
    const g = globalThis as any;
    return g.ctoGate.ask();
  };
  const onGlobalCall = () => (globalThis as any).getGate().ask();
  return null;
}
function hand(x: unknown) {
  return x;
}
class Worker {
  go() {
    this.run();
    this.missing();
    const inner = function (this: { run(): void }) {
      this.run();
    };
    return inner;
  }
  run() {}
  tick = () => this.run();
}
function loose(this: { skip(): void }) {
  this.skip();
}
new Worker().go();
`;

const BLIND_FILES = {
  'src/screens/Blind.tsx': BLIND,
  'src/wallet/runner.ts': `export function useRunner() {\n  return { run: () => 1 };\n}\n`,
  'src/wallet/vault.ts': `export const vault = {\n  read: () => secretRead(),\n};\nfunction secretRead() {}\n`,
  'src/wallet/audit.ts': `export function note(s: string) {\n  return s;\n}\n`,
  'src/wallet/engine.ts': `export class Engine {\n  start() {}\n}\n`,
  'src/wallet/lazy.ts': `export const lazy = 1;\n`,
  'src/wallet/api.ts': `export const api = {\n  send: () => 1,\n};\n`,
  'src/wallet/types.ts': `export type Api = { send(): number };\n`,
  'src/wallet/closure.ts': `import type { Api } from './types';\nimport { type Api as A2, note } from './audit';\nimport { helper } from './closure-helper';\nimport { thing } from 'a-package';\nexport * from './runner';\n// import { vault } from './vault';\nexport const go = () => import('./lazy');\nconst x = require('b-package');\n`,
  'src/wallet/closure-helper.ts': `import { y } from './nowhere';\nexport const helper = 1;\n`,
  'src/wallet/uses.ts': `import * as Store from 'store-package';\nbind(Store);\nStore.getItem('k');\nconst kept = Store;\nexport function bind(s: unknown) {\n  return s;\n}\n// Store.setItem in a comment\nconst label: typeof Store = Store;\nconst words = 'Store and more';\n`,
  'src/wallet/inject.ts': `export function block() {\n  return 1;\n}\nexport const arrow = () => 2;\n`,
  'src/wallet/legacy.js': `module.exports = 1;\n`,
  'src/wallet/sub/old.cjs': `module.exports = 2;\n`,
  'src/wallet/members.ts': `const holder: Record<string, unknown> = {};
holder.assigned = () => 1;
holder['elementAssigned'] = () => 2;
holder.logical ??= () => 3;
holder.plainAssigned = 'x';
export const obj = { ['computedKey']: () => 4, ['computedMethod']() { return 5; }, plainValue: 'x' };
export class K {
  classMethod() {}
  classProp = () => 6;
}
export function withDefault({ destructured = () => 7 }: { destructured?: () => number } = {}) {
  return destructured;
}
const { renamedDefault: local = () => 8 } = {} as { renamedDefault?: () => number };
void local;
`,
  'src/wallet/loads.ts': `import 'side-effect-pkg';
import type { T } from 'type-only-pkg';
import { type U } from 'typed-name-pkg';
import * as Ns from 'ns-pkg';
export { x } from 'reexport-pkg';
export type { Y } from 'type-reexport-pkg';
import eq = require('eq-pkg');
export const lazy = () => import('dyn-pkg');
export const req = () => require('req-pkg');
export const computed = (n: string) => import(n);
`,
};

// A third tree for values taken from a React context: a provider whose value
// is built with useMemo, a hook that returns useContext of it, and screens
// that take its members in every form the app uses (and some it does not).
const CTX_WALLET = `import React, { createContext, useCallback, useContext, useMemo } from 'react';
import { readSecret } from './secret';

type Value = { signWith(x: number): number; status: string };
const WalletContext = createContext<Value | null>(null);

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const signWith = useCallback((x: number) => readSecret(x), []);
  const status = 'ready';
  const value = useMemo(
    () => ({
      signWith,
      status,
      inline: () => readSecret(2),
      method() {
        return readSecret(3);
      },
      list: listOnly,
    }),
    [signWith, status],
  );
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

function listOnly() {
  return 0;
}

export function useWallet(): Value {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet must be used inside WalletProvider');
  return ctx;
}
`;

const CTX_LOCK = `import { createContext, useContext } from 'react';
import { readSecret } from './secret';

const LockContext = createContext({ locked: false });

export function LockProvider() {
  const ask = () => readSecret(5);
  return <LockContext.Provider value={{ locked: true, ask }}>{null}</LockContext.Provider>;
}

export function useLock() {
  return useContext(LockContext);
}
`;

const CTX_SCREEN = `import { useWallet } from '../wallet/WalletContext';
import * as W from '../wallet/WalletContext';
import { useLock } from '../wallet/LockContext';

export function Screen() {
  const { signWith, list } = useWallet();
  const onSign = () => signWith(1);
  const onList = () => list();
  const onPass = () => run(signWith);
  return null;
}
export function Renamed() {
  const { signWith: sign, list: items } = useWallet();
  const onSign = () => sign(1);
  const onItems = () => items();
  return null;
}
export function Whole() {
  const wallet = useWallet();
  const onSign = () => wallet.signWith(1);
  const onInline = () => wallet.inline();
  const onMethod = () => wallet.method();
  const onMember = () => run(wallet.signWith);
  const onAll = () => run(wallet);
  const { signWith: again } = wallet;
  const onAgain = () => again(1);
  const onStatus = () => wallet.status.toString();
  return null;
}
export const onDirect = () => useWallet().signWith(1);
export const onNamespace = () => {
  const w = W.useWallet();
  return w.signWith(1);
};
export function Defaulted() {
  const { signWith = fallback } = useWallet();
  const onSign = () => signWith(1);
  return null;
}
export function NotConst() {
  let wallet = useWallet();
  const onSign = () => wallet.signWith(1);
  return null;
}
export function Locked() {
  const { ask } = useLock();
  const onAsk = () => ask();
  return null;
}
function run(f: unknown) {
  return f;
}
function fallback(x: number) {
  return x;
}
`;

const CTX_FILES = {
  'src/wallet/WalletContext.tsx': CTX_WALLET,
  'src/wallet/LockContext.tsx': CTX_LOCK,
  'src/wallet/secret.ts': `export function readSecret(x: number) {\n  return x;\n}\n`,
  'src/screens/Screen.tsx': CTX_SCREEN,
};

/** The 1-based line of the first occurrence of `needle` in `text`. */
const lineIn = (text, needle) => text.slice(0, text.indexOf(needle)).split('\n').length;

// ---------------------------------------------------------------------------
// The checks, written once and run against the real helper and every mutant
// ---------------------------------------------------------------------------

const throwsWith = (fn, pattern) => {
  try {
    fn();
    return false;
  } catch (e) {
    return pattern.test(String(e && e.message));
  }
};

async function runChecks(lib, record) {
  // `detail` is a function, called only when the check fails, so that building the detail can never end the run.
  const guard = (name, fn, detail = () => '') => {
    let ok = false;
    let why = '';
    try {
      ok = Boolean(fn());
      if (!ok) why = String(detail());
    } catch (e) {
      why = `threw: ${e && e.message}`;
    }
    record(name, ok, why);
  };
  const q = lib.createSourceQuery({ files: FILES });
  const PAY_REL = 'src/screens/Pay.tsx';

  // parse, imports, scanTree
  guard('parse: a file is parsed once and the tree is cached', () => q.parse(PAY_REL) === q.parse('./src/screens/Pay.tsx'));
  guard('parse: a file that does not exist throws, naming it', () => throwsWith(() => q.parse('src/screens/Nope.tsx'), /no such file: src\/screens\/Nope\.tsx/));
  guard('imports: a renamed import keeps both names, and a type-only import is marked', () => {
    const imps = q.imports(PAY_REL);
    const fin = imps.find((i) => i.local === 'finalize');
    const typ = imps.find((i) => i.local === 'Quote');
    const ns = imps.find((i) => i.local === 'audit');
    const def = imps.find((i) => i.local === 'record');
    return fin && fin.imported === 'finish' && fin.module === '../wallet/flow' && !fin.typeOnly && typ && typ.typeOnly &&
      ns && ns.imported === '*' && def && def.imported === 'default';
  });
  guard('scanTree: every .ts and .tsx file under a folder, sorted, without declaration files and without other folders', () => {
    const list = q.scanTree('src');
    return JSON.stringify(list) === JSON.stringify(['src/i18n/T.tsx', 'src/screens/Pay.tsx', 'src/screens/Two.tsx', 'src/wallet/audit.ts',
      'src/wallet/flow.ts', 'src/wallet/index.ts', 'src/wallet/keys.ts', 'src/wallet/record.ts', 'src/wallet/vault.ts']);
  }, () => JSON.stringify(q.scanTree('src')));
  guard('resolveModule: an import without an extension finds .ts, .tsx and a folder\'s index.ts; a package import is null', () =>
    q.resolveModule(PAY_REL, '../wallet/flow') === 'src/wallet/flow.ts' && q.resolveModule(PAY_REL, '../i18n/T') === 'src/i18n/T.tsx' &&
    q.resolveModule('src/screens/Two.tsx', '../wallet') === 'src/wallet/index.ts' && q.resolveModule(PAY_REL, 'react') === null &&
    q.resolveModule(PAY_REL, '../wallet/gone') === null);

  // findFunction
  guard('findFunction: a function declaration, with its line', () => {
    const f = q.findFunction(PAY_REL, 'PayScreen');
    return f.name === 'PayScreen' && f.line === lineIn(PAY, 'export function PayScreen');
  });
  guard('findFunction: a handler wrapped in useCallback is the function inside it', () => {
    const f = q.findFunction(PAY_REL, 'onPay');
    return f.line === lineIn(PAY, 'const onPay') && JSON.stringify(q.callsInOrder(f)) === '["prepare","finalize"]';
  });
  guard('findFunction: a const arrow function and a nested function declaration', () =>
    q.findFunction(PAY_REL, 'onPreview').line === lineIn(PAY, 'const onPreview') && q.findFunction(PAY_REL, 'signLater').line === lineIn(PAY, 'function signLater'));
  guard('findFunction: a missing function throws ("not found"), so a check cannot pass by looking at nothing', () =>
    throwsWith(() => q.findFunction(PAY_REL, 'onRefund'), /function onRefund not found in src\/screens\/Pay\.tsx/));
  guard('findFunction: a name defined twice throws and lists both lines', () =>
    throwsWith(() => q.findFunction('src/screens/Two.tsx', 'onSave'), new RegExp(`defined 2 times .*lines ${lineIn(TWO, 'const onSave')}, `)));
  guard('findFunction: { within } picks the copy inside the named function', () =>
    q.findFunction('src/screens/Two.tsx', 'onSave', { within: 'B' }).line === TWO.split('\n').findIndex((l, i) => i > lineIn(TWO, 'function B') && l.includes('const onSave')) + 1);
  guard('findFunction: { within } naming a function that does not hold it throws', () =>
    throwsWith(() => q.findFunction('src/screens/Two.tsx', 'onSave', { within: 'C' }), /onSave inside C not found/));

  // calls
  guard('calls: plain, member and package calls in the order they appear; an outer call before the calls in its arguments', () =>
    JSON.stringify(q.callsInOrder(q.findFunction(PAY_REL, 'onPreview'))) === '["formatAmount","outer","inner","audit.note"]',
  () => JSON.stringify(q.callsInOrder(q.findFunction(PAY_REL, 'onPreview'))));
  guard('calls: each entry has its dotted name, its last part and its line', () => {
    const c = q.calls(q.findFunction(PAY_REL, 'onPreview')).find((x) => x.name === 'audit.note');
    return c && c.callee === 'note' && c.kind === 'call' && c.line === lineIn(PAY, "audit.note('preview')");
  });

  // reach: a forbidden call two files away
  // Computed once for several checks; when it throws, each of them fails on its own instead of ending the run.
  let pay = null;
  try {
    pay = q.reach(PAY_REL, 'onPay');
  } catch {
    pay = null;
  }
  guard('reach: a call moved out of the handler into one helper file and then another is still found (onPay → finish → submit → signWith)',
    () => pay.has('signWith'));
  guard('reach: and it says how: the path runs through the renamed import and both helpers', () => {
    const path = pay.pathTo('signWith');
    return Array.isArray(path) && path[0] === `${PAY_REL}:${lineIn(PAY, 'const onPay')} onPay` &&
      path.includes(`${PAY_REL}:${lineIn(PAY, 'await finalize')} finalize`) &&
      path.includes(`src/wallet/flow.ts:${lineIn(FLOW, 'await submit')} submit`) &&
      path[path.length - 1] === `src/wallet/flow.ts:${lineIn(FLOW, '  signWith(q)')} signWith`;
  }, () => JSON.stringify(pay?.pathTo('signWith')));
  guard('reach: a renamed import is recorded under both names (finalize, finish)', () => pay.has('finalize') && pay.has('finish'));
  guard('reach: a renamed package import, which is not followed, is recorded under its original name too (askDevice is requireLocalAuth)', () => {
    const r = q.reach(PAY_REL, 'onAsk');
    return r.has('askDevice') && r.has('requireLocalAuth') && r.functions.length === 1;
  });
  guard('reach: it keeps going inside the reached module (signWith → importedKeyVault.read)', () => pay.has('importedKeyVault.read'));
  guard('reach: the text of the handler itself does not mention signWith (the kind of check that passes for the wrong reason)', () => {
    const f = q.findFunction(PAY_REL, 'onPay');
    return !f.node.getText().includes('signWith');
  });
  guard('reach: every function visited is listed', () =>
    JSON.stringify(pay.functions) === JSON.stringify([`${PAY_REL}:${lineIn(PAY, 'const onPay')} onPay`, 'src/wallet/flow.ts:3 prepare',
      'src/wallet/flow.ts:9 finish', 'src/wallet/flow.ts:6 helper', 'src/wallet/flow.ts:12 submit', 'src/wallet/keys.ts:1 signWith',
      'src/wallet/keys.ts:4 importedKeyVault.read']),
  () => JSON.stringify(pay?.functions));
  guard('reach: a handler that does not reach it is told apart (onPreview has no signWith, but has its own calls)', () => {
    const r = q.reach(PAY_REL, 'onPreview');
    return !r.has('signWith') && r.has('formatAmount') && r.has('audit.note') && r.has('note') && r.pathTo('signWith') === null;
  });
  guard('reach: a missing entry throws, never an empty answer', () => throwsWith(() => q.reach(PAY_REL, 'onRefund'), /not found/));
  guard('reach: a default import is followed (onRecord → record → logOnly)', () => q.reach(PAY_REL, 'onRecord').has('logOnly'));
  guard('reach: a method of an imported object literal is followed (onPeek → vault.read → secretRead)', () => {
    const r = q.reach(PAY_REL, 'onPeek');
    return r.has('vault.read') && r.has('secretRead');
  });
  guard('reach: a function passed on as a value is followed (onDefer → schedule(signLater) → local)', () => {
    const r = q.reach(PAY_REL, 'onDefer');
    return r.has('schedule') && r.has('signLater') && r.has('local');
  });
  guard('reach: { followReferences: false } follows calls only', () => {
    const r = q.reach(PAY_REL, 'onDefer', { followReferences: false });
    return r.has('schedule') && !r.has('local');
  });
  guard('reach: { stopAt } records the name and does not follow it', () => {
    const r = q.reach(PAY_REL, 'onPay', { stopAt: ['finish'] });
    return r.has('finish') && !r.has('signWith') && !r.has('submit');
  });
  guard('reach: a re-export through a barrel file is followed (sign from ../wallet is keys.ts\'s signWith)', () => {
    const r = q.reach('src/screens/Two.tsx', 'onBarrel');
    return r.has('sign') && r.has('signWith') && r.has('importedKeyVault.read');
  });
  guard('reach: a call by an alias is recorded under the original name too (sw is signWith)', () => {
    const r = q.reach('src/screens/Two.tsx', 'onAlias');
    return r.has('sw') && r.has('signWith') && r.has('importedKeyVault.read');
  });
  guard('reach: same-named helpers in two components resolve by scope (A\'s go is safe, B\'s go signs)', () =>
    !q.reach('src/screens/Two.tsx', 'onSave', { within: 'A' }).has('signWith') && q.reach('src/screens/Two.tsx', 'onSave', { within: 'B' }).has('signWith'));
  guard('reach: recursion and mutual recursion end (again → again; ping → pong → ping)', () =>
    q.reach('src/screens/Two.tsx', 'onRecursive').has('again') && q.reach('src/wallet/flow.ts', 'ping').has('pong'));
  guard('reach: a relative import that names no file is listed as unresolved', () => {
    const r = q.reach(PAY_REL, 'onLost');
    return r.has('gone') && JSON.stringify(r.unresolved) === '["src/wallet/gone"]' && pay.unresolved.length === 0;
  });

  // reach: what it did NOT follow, and why
  const b = lib.createSourceQuery({ files: BLIND_FILES });
  const BL = 'src/screens/Blind.tsx';
  const nf = (entry) => {
    const r = b.reach(BL, entry);
    return r.notFollowed;
  };
  const only = (entry) => {
    const list = nf(entry);
    return list.length === 1 ? list[0] : { reason: `${list.length} entries: ${JSON.stringify(list.map((e) => e.at))}` };
  };
  guard('notFollowed: a package\'s function, with the package (onPkg → formatAmount)', () => {
    const e = only('onPkg');
    return e.reason === 'package import' && e.module === 'some-package' && e.name === 'formatAmount' && e.at === `${BL}:${lineIn(BLIND, 'const onPkg')} formatAmount`;
  }, () => JSON.stringify(nf('onPkg')));
  guard('notFollowed: a call of a parameter is an unknown binding, and says it is a parameter', () => {
    const e = only('onParam');
    return e.reason === 'unknown binding' && e.name === 'cb' && e.binding.kind === 'parameter';
  }, () => JSON.stringify(nf('onParam')));
  guard('notFollowed: a hook result renamed by destructuring says which call made it and which property it was (go is useRunner().run)', () => {
    const e = only('onHook');
    return e.reason === 'unknown binding' && e.name === 'go' && e.binding.kind === 'variable' && e.binding.from === 'useRunner' && e.binding.property === 'run';
  }, () => JSON.stringify(nf('onHook')));
  guard('notFollowed: React\'s state setter is the second name taken from useState, imported from react', () => {
    const e = only('onToggle');
    return e.name === 'setOn' && e.binding.from === 'useState' && e.binding.fromModule === 'react' && e.binding.position === 1;
  }, () => JSON.stringify(nf('onToggle')));
  guard('notFollowed: a method of a parameter is a member of an unknown object', () => {
    const e = only('onMember');
    return e.reason === 'member of an unknown object' && e.name === 'api.send' && e.binding.kind === 'parameter';
  }, () => JSON.stringify(nf('onMember')));
  guard('notFollowed: a call of a global (fetch) and through a global (JSON.parse) say "global"; a method of a call result says "call result"', () => {
    const f = only('onFetch');
    const list = nf('onBuiltin');
    const json = list.find((e) => e.name === 'JSON.parse');
    const map = list.find((e) => e.name === 'map');
    return f.name === 'fetch' && f.binding.kind === 'global' && json && json.binding.kind === 'global' && map && map.binding.kind === 'call result';
  }, () => JSON.stringify([nf('onFetch'), nf('onBuiltin')]));
  guard('notFollowed: a computed callee and a dynamic import of a relative file are listed as computed; a dynamic import of a package as a package', () => {
    const c = only('onComputed');
    const l = only('onLazy');
    const p = only('onLazyPkg');
    return c.reason === 'computed callee' && l.reason === 'computed callee' && l.name === 'import(../wallet/lazy)' &&
      p.reason === 'package import' && p.module === 'lazy-package';
  }, () => JSON.stringify([nf('onComputed'), nf('onLazy'), nf('onLazyPkg')]));
  guard('notFollowed: a function written inline and called at once is not listed (its body is followed: onNow reaches audit.note)', () => {
    const r = b.reach(BL, 'onNow');
    return r.notFollowed.length === 0 && r.has('audit.note');
  }, () => JSON.stringify(nf('onNow')));
  guard('reach: an object literal handed on as a value has its function members followed (onObject → vault.read → secretRead), and is not listed', () => {
    const r = b.reach(BL, 'onObject');
    return r.has('secretRead') && !r.notFollowed.some((e) => e.name === 'vault');
  }, () => JSON.stringify(b.reach(BL, 'onObject').notFollowed));
  guard('notFollowed: a namespace handed on as a value is listed ("object passed as a value")', () =>
    nf('onNamespace').some((e) => e.name === 'audit' && e.reason === 'object passed as a value'));
  guard('notFollowed: an unresolved relative import is listed with its module', () => {
    const e = only('onLost');
    return e.reason === 'unresolved relative import' && e.module === 'src/wallet/gone';
  }, () => JSON.stringify(nf('onLost')));
  guard('notFollowed: an imported class is an unknown binding naming the import, and a method of the new instance a call result', () => {
    const list = nf('onClass');
    const cls = list.find((e) => e.name === 'Engine');
    const start = list.find((e) => e.name === 'start');
    return cls && cls.reason === 'unknown binding' && cls.binding.kind === 'imported value' && cls.binding.module === '../wallet/engine' &&
      start && start.reason === 'member of an unknown object';
  }, () => JSON.stringify(nf('onClass')));
  guard('notFollowed: a name in stopAt is listed as stopped', () =>
    q.reach(PAY_REL, 'onPay', { stopAt: ['finish'] }).notFollowed.some((e) => e.name === 'finalize' && e.reason === 'stopped by stopAt'));
  guard('notFollowed: a fully followed entry lists nothing (onPay)', () => pay.notFollowed.length === 0, () => JSON.stringify(pay?.notFollowed));
  guard('reachModule: the whole file is the entry: top-level code, the class and every handler', () => {
    const r = b.reachModule(BL);
    const names = r.notFollowed.map((e) => e.name);
    return r.functions[0] === `${BL}:1 (module)` && names.includes('Worker') && names.includes('formatAmount') && names.includes('fetch') && r.has('secretRead');
  }, () => JSON.stringify(b.reachModule(BL).notFollowed.map((e) => e.name)));
  guard('reach: this.run() in a method, and in an arrow function a class property holds, is the class\'s own run; an undeclared one, and this in a plain function (also one inside a method), are listed', () => {
    const r = b.reachModule(BL);
    const names = r.notFollowed.map((e) => e.name);
    const runs = r.notFollowed.filter((e) => e.name === 'this.run');
    return r.has('Worker.run') && runs.length === 1 && runs[0].line === lineIn(BLIND, 'const inner = function') + 1 && names.includes('this.missing') &&
      names.includes('this.skip') && r.notFollowed.find((e) => e.name === 'this.skip').binding.kind === 'this';
  }, () => JSON.stringify(b.reachModule(BL).notFollowed.map((e) => e.name)));

  // cannotHide, the shared rule
  const hide = (entry, name, opts) => b.cannotHide(nf(entry).find((e) => e.name === name), opts);
  guard('cannotHide 1: a package import is left out, unless its package is kept', () =>
    hide('onPkg', 'formatAmount') && !hide('onPkg', 'formatAmount', { keepPackages: ['some-'] }));
  guard('cannotHide 2: a call through a built-in global is left out; fetch (a global that is not a built-in) is not', () =>
    hide('onBuiltin', 'JSON.parse') && !hide('onFetch', 'fetch'));
  guard('cannotHide 3: React\'s state setter is left out; another hook result is not', () => hide('onToggle', 'setOn') && !hide('onHook', 'go'));
  guard('cannotHide 4: a method no app source defines is left out (map); one an app object defines is not (api.send, Engine\'s start)', () =>
    hide('onBuiltin', 'map') && !hide('onMember', 'api.send') && !hide('onClass', 'start'));
  guard('cannotHide: a parameter, a computed callee, a namespace and an unresolved import stay in the list', () =>
    !hide('onParam', 'cb') && !hide('onComputed', nf('onComputed')[0].name) && !hide('onNamespace', 'audit') && !hide('onLost', 'gone'));
  guard('definedMemberNames: methods, function-valued properties and class methods count; a type\'s members and plain values do not', () => {
    const m = b.definedMemberNames(['src']);
    return m.has('read') && m.has('send') && m.has('start') && m.has('run') && !m.has('lazy') && !m.has('items');
  }, () => JSON.stringify([...b.definedMemberNames(['src'])]));

  // reachAudit
  const audit = (r, opts) => lib.reachAudit(r, { ignore: (e) => b.cannotHide(e), ...opts });
  guard('reachAudit: a forbidden name reached through a helper is a hit, with its path', () => {
    const v = lib.reachAudit(q.reach(PAY_REL, 'onPay'), { forbidden: (n) => n === 'signWith' });
    return !v.ok && v.hits.length === 1 && v.hits[0].name === 'signWith' && v.hits[0].path.length === 4 && v.hitText.includes('flow.ts');
  });
  guard('reachAudit: a forbidden property taken from a hook under another name is a hit (go is useRunner().run)', () => {
    const v = audit(b.reach(BL, 'onHook'), { forbidden: (n) => n === 'run', expected: ['go (unknown binding: variable from useRunner .run)'] });
    return v.hits.length === 1 && v.hits[0].name.startsWith('run (at ');
  });
  guard('reachAudit: a forbidden package is a hit through the module of a not-followed place', () => {
    const v = audit(b.reach(BL, 'onPkg'), { forbidden: (n) => n === 'some-package' });
    return v.hits.length === 1;
  });
  guard('reachAudit: the places it could not see are keyed by name and reason, without the line', () => {
    const v = audit(b.reach(BL, 'onParam'), { forbidden: () => false });
    return JSON.stringify(v.blindSpots) === '["cb (unknown binding: parameter)"]';
  }, () => JSON.stringify(audit(b.reach(BL, 'onParam'), { forbidden: () => false }).blindSpots));
  guard('reachAudit: a place not in the expected list fails and asks a person to look', () => {
    const v = audit(b.reach(BL, 'onParam'), { forbidden: () => false, expected: [] });
    return !v.ok && v.added.length === 1 && /NEW, a person has to look: cb \(unknown binding: parameter\) at src\/screens\/Blind\.tsx:\d+ cb/.test(v.blindText);
  });
  guard('reachAudit: an expected place no longer seen fails too, so the list stays exact', () => {
    const v = audit(b.reach(BL, 'onParam'), { forbidden: () => false, expected: ['cb (unknown binding: parameter)', 'old (unknown binding: parameter)'] });
    return !v.ok && JSON.stringify(v.gone) === '["old (unknown binding: parameter)"]' && v.blindText.includes('no longer seen');
  });
  guard('reachAudit: nothing forbidden and exactly the expected places: ok', () =>
    audit(b.reach(BL, 'onParam'), { forbidden: () => false, expected: ['cb (unknown binding: parameter)'] }).ok);

  // importClosure, namesIn, usesOf, withCallInjected
  guard('importClosure: value imports and re-exports are followed; a type-only import and a commented one are not', () => {
    const c = b.importClosure('src/wallet/closure.ts');
    return JSON.stringify(c.files) === JSON.stringify(['src/wallet/closure.ts', 'src/wallet/audit.ts', 'src/wallet/closure-helper.ts', 'src/wallet/runner.ts']);
  }, () => JSON.stringify(b.importClosure('src/wallet/closure.ts').files));
  guard('importClosure: packages, dynamic loads (import() and require()) and unresolved imports are listed', () => {
    const c = b.importClosure('src/wallet/closure.ts');
    return JSON.stringify(c.packages.map((p) => p.module)) === '["a-package"]' &&
      JSON.stringify(c.dynamic.map((d) => `${d.how} ${d.spec}`)) === '["import() ./lazy","require() b-package"]' &&
      JSON.stringify(c.unresolved.map((u) => `${u.rel} ${u.module}`)) === '["src/wallet/closure-helper.ts ./nowhere"]';
  }, () => JSON.stringify(b.importClosure('src/wallet/closure.ts')));
  guard('dynamicLoads: the import() and require() calls of one file, with their specifiers', () =>
    JSON.stringify(b.dynamicLoads('src/wallet/closure.ts').map((d) => `${d.how} ${d.spec}`)) === '["import() ./lazy","require() b-package"]');
  guard('scriptsNotScanned: the JavaScript files under a folder, which scanTree leaves out', () =>
    JSON.stringify(b.scriptsNotScanned('src')) === '["src/wallet/legacy.js","src/wallet/sub/old.cjs"]' && !b.scanTree('src').includes('src/wallet/legacy.js'),
  () => JSON.stringify(b.scriptsNotScanned('src')));
  guard('namesIn: identifiers and strings of the code; a name only in a comment is not seen', () => {
    const n = b.namesIn('src/wallet/uses.ts');
    return n.identifiers.has('Store') && n.identifiers.has('getItem') && !n.identifiers.has('setItem') &&
      n.strings.some((s) => s.text === 'store-package') && n.strings.some((s) => s.text === 'Store and more');
  });
  guard('usesOf: every use of a name by kind (import, argument with its callee, member, value), type positions left out', () => {
    const u = b.usesOf('src/wallet/uses.ts', 'Store').map((x) => `${x.kind}${x.callee ? ` ${x.callee}` : ''}${x.member ? ` .${x.member}` : ''}`);
    return JSON.stringify(u) === '["import","argument bind","member .getItem","value","value"]';
  }, () => JSON.stringify(b.usesOf('src/wallet/uses.ts', 'Store')));
  guard('withCallInjected: a statement first in a block body, an expression body wrapped, an import before the first statement; reach sees the call', () => {
    const t1 = b.withCallInjected('src/wallet/inject.ts', 'block', { importLine: "import { moved } from './moved';", statement: 'moved();' });
    const t2 = b.withCallInjected('src/wallet/inject.ts', 'arrow', { statement: 'moved();' });
    const o = lib.createSourceQuery({ files: BLIND_FILES, overlay: { 'src/wallet/inject.ts': t1, 'src/wallet/moved.ts': 'export function moved() {\n  return secret();\n}\n' } });
    return t1.startsWith("import { moved } from './moved';\nexport function block() {\nmoved();\n") && t2.includes('export const arrow = () => {\nmoved();\nreturn (2);\n}') &&
      o.reach('src/wallet/inject.ts', 'block').has('secret');
  }, () => b.withCallInjected('src/wallet/inject.ts', 'arrow', { statement: 'moved();' }));
  guard('withCallInjected: with no function named, the statement goes at the end of the file; a missing function throws', () =>
    b.withCallInjected('src/wallet/inject.ts', null, { statement: 'moved();' }).endsWith('\nmoved();\n') &&
      throwsWith(() => b.withCallInjected('src/wallet/inject.ts', 'nope', { statement: 'x();' }), /nope not found/));

  // movedCallMutants: the overlays a "nothing forbidden is reachable" check must catch
  const signSpec = { name: 'signWith', from: '../wallet/keys', call: (n) => `${n}(1)` };
  let mm = null;
  try {
    mm = lib.movedCallMutants(q, { rel: PAY_REL, entry: 'onPreview', forbidden: signSpec });
  } catch {
    mm = null;
  }
  const mq = (overlay) => lib.createSourceQuery({ files: FILES, overlay, base: q });
  guard('movedCallMutants: in each of the four mutants signWith is reachable from the entry; on the real tree it is not', () =>
    !q.reach(PAY_REL, 'onPreview').has('signWith') && ['direct', 'moved', 'renamed', 'passed'].every((k) => mq(mm[k]).reach(PAY_REL, 'onPreview').has('signWith')));
  guard('movedCallMutants: only the direct mutant writes the forbidden name in the entry (a text pin of the entry misses the other three)', () =>
    mm.direct[PAY_REL].includes('signWith(1)') && ['moved', 'renamed', 'passed'].every((k) => !mm[k][PAY_REL].includes('signWith')));
  guard('movedCallMutants: the new file sits next to the entry; renamed imports under another name; passed hands the function on without calling it', () =>
    mm.moved['src/screens/moved-call-mutant.ts'].startsWith("import { signWith } from '../wallet/keys';") &&
      mm.renamed['src/screens/moved-call-mutant.ts'].includes('import { signWith as renamedForMutant }') &&
      mm.passed[PAY_REL].includes('setTimeout(movedCall, 0);') && !/movedCall\(\)/.test(mm.passed[PAY_REL]));
  guard('movedCallMutants: for a global, renamed takes it into a variable first, and the audit still finds it', () => {
    const g = lib.movedCallMutants(q, { rel: PAY_REL, entry: 'onPreview', forbidden: { global: 'console', call: (n) => `${n}.log('x')` } });
    const isConsole = (n) => /^console(\.|$)/.test(n);
    return g.renamed['src/screens/moved-call-mutant.ts'].includes('const renamedForMutant = console;') &&
      ['direct', 'moved', 'renamed', 'passed'].every((k) => lib.reachAudit(mq(g[k]).reach(PAY_REL, 'onPreview'), { forbidden: isConsole }).hits.length > 0) &&
      lib.reachAudit(q.reach(PAY_REL, 'onPreview'), { forbidden: isConsole }).hits.length === 0;
  });
  guard('movedCallMutants: with no entry function the statement goes at the end of the file, and reachModule sees it', () => {
    const m = lib.movedCallMutants(q, { rel: 'src/wallet/audit.ts', entry: null, forbidden: { name: 'signWith', from: './keys', call: (n) => `${n}(1)` } });
    return !q.reachModule('src/wallet/audit.ts').has('signWith') && ['direct', 'moved', 'renamed', 'passed'].every((k) => mq(m[k]).reachModule('src/wallet/audit.ts').has('signWith'));
  });

  // JSX
  const switches = q.jsxElements(PAY_REL, 'Switch');
  guard('jsxElements: every element of the tag, in source order, with its line and the function it sits in', () =>
    switches.length === 3 && switches[0].line === lineIn(PAY, '<Switch\n') && switches.every((s) => s.within === 'PayScreen' && s.tag === 'Switch'));
  guard('jsxElements: two switches written with their props reordered and reformatted have the same attributes and spreads', () => {
    const [a, b] = switches;
    return a.text('accessibilityLabel') === "t('label')" && b.text('accessibilityLabel') === "t('label')" &&
      a.text('value') === 'on' && b.text('value') === 'on' && a.text('onValueChange') === 'setOn' &&
      JSON.stringify(a.spreads) === '["colors(theme)"]' && JSON.stringify(b.spreads) === '["colors(theme)"]';
  }, () => JSON.stringify(switches.slice(0, 2).map((s) => [[...s.attributes], s.spreads])));
  guard('jsxElements: an element without the attribute is told apart', () =>
    !switches[2].has('accessibilityLabel') && switches[2].text('accessibilityLabel') === null && switches[2].text('value') === '!on' &&
    switches[2].spreads.length === 0);
  guard('jsxElements: a bare attribute, a string attribute and a multi-line expression, normalized', () => {
    const [btn] = q.jsxElements(PAY_REL, 'Button');
    return btn && btn.attributes.get('disabled').kind === 'true' && btn.attributes.get('title').kind === 'string' && btn.text('title') === 'Go' &&
      btn.text('onPress') === '() => onPay(a || b)';
  }, () => JSON.stringify([...(q.jsxElements(PAY_REL, 'Button')[0]?.attributes ?? [])]));
  guard('parentElement, jsxElementsWithin and childText: the row around a text, the <T> inside it, its words with spacing collapsed', () => {
    const [text] = q.jsxElements(PAY_REL, 'Text');
    const row = q.parentElement(text);
    const inner = row ? q.jsxElementsWithin(row, 'T') : [];
    return row && row.tag === 'View' && row.text('style') === 'styles.row' && inner.length === 1 && inner[0].childText === 'Visible words';
  });
  guard('parentElement: across a render callback, an element\'s parent is the element around the callback', () => {
    const [row] = q.jsxElements(PAY_REL, 'Row');
    const p = row ? q.parentElement(row) : null;
    return p && p.tag === 'View' && !p.has('style') && p.line === lineIn(PAY, '    <View>');
  });
  guard('jsxElementsIn: every file under a folder (the three switches of Pay.tsx, nothing else)', () =>
    q.jsxElementsIn('src', 'Switch').length === 3 && q.jsxElementsIn('src/wallet', 'Switch').length === 0);

  // overlay
  guard('overlay: a replaced file is read from the overlay, the others as before; an added file is scanned', () => {
    const o = lib.createSourceQuery({ files: FILES, overlay: { 'src/wallet/flow.ts': FLOW.replace('  signWith(q);\n', '  void q;\n'), 'src/screens/New.tsx': 'export const x = <Switch />;\n' } });
    return !o.reach(PAY_REL, 'onPay').has('signWith') && o.reach('src/screens/Two.tsx', 'onBarrel').has('signWith') &&
      o.scanTree('src').includes('src/screens/New.tsx') && o.jsxElementsIn('src', 'Switch').length === 4;
  });
  guard('base: an overlay query reuses the base query\'s trees for the files it does not replace, and parses its own for those it does', () => {
    const o = lib.createSourceQuery({ files: FILES, overlay: { 'src/wallet/flow.ts': FLOW.replace('  signWith(q);\n', '  void q;\n') }, base: q });
    return o.parse(PAY_REL) === q.parse(PAY_REL) && o.parse('src/wallet/flow.ts') !== q.parse('src/wallet/flow.ts') &&
      !o.reach(PAY_REL, 'onPay').has('signWith') && q.reach(PAY_REL, 'onPay').has('signWith');
  });

  // Calls through the global object: never left out of a list, however they are spelled.
  const globalEntry = (entry) => nf(entry).find((e) => /ask$/.test(e.name));
  guard('cannotHide: a call rooted at the global object stays in the list, cast and optional ((globalThis as any).ctoGate?.ask())', () => {
    const e = globalEntry('onGlobal');
    return e && !b.definedMemberNames().has('ask') && !b.cannotHide(e);
  }, () => JSON.stringify(nf('onGlobal')));
  guard('cannotHide: the same through an element access with a string (globalThis[\'ctoGate\'].ask()) and through window', () =>
    !b.cannotHide(globalEntry('onGlobalElement')) && !b.cannotHide(globalEntry('onWindow')), () => JSON.stringify([nf('onGlobalElement'), nf('onWindow')]));
  guard('cannotHide: the same through a variable set to the global object (const g = globalThis; g.ctoGate.ask())', () => {
    const e = globalEntry('onGlobalAlias');
    return e && e.binding.init === 'globalThis' && !b.cannotHide(e);
  }, () => JSON.stringify(nf('onGlobalAlias')));
  guard('cannotHide: the same through a call result whose chain starts at the global object ((globalThis as any).getGate().ask())', () => {
    const e = globalEntry('onGlobalCall');
    return e && e.binding.kind === 'call result' && e.binding.root === 'globalThis' && !b.cannotHide(e);
  }, () => JSON.stringify(nf('onGlobalCall')));

  // definedMemberNames: every way an app source can give a member a function
  const members = () => b.definedMemberNames(['src/wallet/members.ts']);
  guard('definedMemberNames: x.m = fn, x[\'m\'] = fn and x.m ??= fn count; x.m = \'text\' does not', () => {
    const m = members();
    return m.has('assigned') && m.has('elementAssigned') && m.has('logical') && !m.has('plainAssigned');
  }, () => JSON.stringify([...members()]));
  guard('definedMemberNames: an object literal\'s computed string key counts, for a property and for a method; a plain value does not', () => {
    const m = members();
    return m.has('computedKey') && m.has('computedMethod') && !m.has('plainValue');
  }, () => JSON.stringify([...members()]));
  guard('definedMemberNames: a class method and a class property holding a function count', () => members().has('classMethod') && members().has('classProp'),
    () => JSON.stringify([...members()]));
  guard('definedMemberNames: a destructuring default counts, also a renamed one ({ m: local = fn })', () => members().has('destructured') && members().has('renamedDefault'),
    () => JSON.stringify([...members()]));

  // loadsOf and packageLoadRows
  guard('loadsOf: every run-time load of a file, by how it is made; import type and export type are left out', () => {
    const l = b.loadsOf('src/wallet/loads.ts').map((x) => `${x.how} ${x.module}`);
    return JSON.stringify(l) === JSON.stringify(['import side-effect-pkg', 'import typed-name-pkg', 'import ns-pkg', 'export from reexport-pkg', 'import = eq-pkg',
      'import() dyn-pkg', 'require() req-pkg', 'import() ?']);
  }, () => JSON.stringify(b.loadsOf('src/wallet/loads.ts').map((x) => `${x.how} ${x.module}`)));
  const pkgRows = (qq, expected) => lib.packageLoadRows(qq, { label: 'pkg', pkg: 'ns-pkg', expected });
  const lq = lib.createSourceQuery({ files: { 'src/wallet/wrapper.ts': "import * as Ns from 'ns-pkg';\nexport const ns = Ns;\n", 'src/wallet/other.ts': 'export const y = 1;\n' } });
  guard('packageLoadRows: the files that load a package are pinned, with the five mutants a new loader is (import, renamed, re-export, import(), require())', () => {
    const rows = pkgRows(lq, ['src/wallet/wrapper.ts']);
    return rows.length === 7 && rows.every((r) => r[1]);
  }, () => JSON.stringify(pkgRows(lq, ['src/wallet/wrapper.ts']).filter((r) => !r[1])));
  guard('packageLoadRows: a second loader fails the first row; a load by a computed name, or a JavaScript file, fails the second', () => {
    const two = pkgRows(lq.withOverlay({ 'src/wallet/other.ts': "export * from 'ns-pkg/sub';\n" }), ['src/wallet/wrapper.ts']);
    const computed = pkgRows(lq.withOverlay({ 'src/wallet/other.ts': 'export const f = (n: string) => import(n);\n' }), ['src/wallet/wrapper.ts']);
    const script = pkgRows(lq.withOverlay({ 'src/wallet/old.js': 'module.exports = 1;\n' }), ['src/wallet/wrapper.ts']);
    return !two[0][1] && two[1][1] && computed[0][1] && !computed[1][1] && !script[1][1];
  });

  // forbiddenFile, several mutant calls, stopAt in reachCheckRows, boundaryRow
  guard('reachAudit: forbiddenFile makes every function of that file a hit, with its path (onPay reaches flow.ts)', () => {
    const v = lib.reachAudit(q.reach(PAY_REL, 'onPay'), { forbidden: () => false, forbiddenFile: (f) => f === 'src/wallet/flow.ts' });
    const h = v.hits.find((x) => x.name === 'submit (a function of src/wallet/flow.ts)');
    return h && h.path.length === 3 && lib.reachAudit(q.reach(PAY_REL, 'onPreview'), { forbidden: () => false, forbiddenFile: (f) => f === 'src/wallet/flow.ts' }).hits.length === 0;
  }, () => JSON.stringify(lib.reachAudit(q.reach(PAY_REL, 'onPay'), { forbidden: () => false, forbiddenFile: (f) => f === 'src/wallet/flow.ts' }).hits));
  const sign = { name: 'signWith', from: '../wallet/keys', call: (n) => `${n}(1)` };
  const note = { name: 'note', from: '../wallet/audit', call: (n) => `${n}('x')` };
  guard('reachCheckRows: a list of mutant calls gives four rows for each, named by the call', () => {
    const rows = lib.reachCheckRows(q, { label: 'L', rel: PAY_REL, entry: 'onRecord', forbidden: (n) => n === 'signWith' || n === 'note', mutant: [sign, note], expected: [], listName: 'x' });
    return rows.length === 10 && rows.every((r) => r[1]) && rows.filter((r) => r[0].endsWith(' (note)')).length === 4 && rows.filter((r) => r[0].endsWith(' (signWith)')).length === 4;
  }, () => JSON.stringify(lib.reachCheckRows(q, { label: 'L', rel: PAY_REL, entry: 'onRecord', forbidden: (n) => n === 'signWith' || n === 'note', mutant: [sign, note], expected: [], listName: 'x' }).map((r) => r.slice(0, 2))));
  guard('reachCheckRows: forbiddenFile is used for the mutants too (a mutant that only reaches a function of the forbidden file is caught)', () => {
    const rows = lib.reachCheckRows(q, { label: 'L', rel: PAY_REL, entry: 'onRecord', forbidden: () => false, forbiddenFile: (f) => f === 'src/wallet/keys.ts', mutant: sign, expected: [], listName: 'x' });
    return rows.length === 6 && rows.every((r) => r[1]);
  });
  guard('reachCheckRows: { stopAt } is a boundary: onPay reaches signWith only through finish, so stopped there it does not, and the stop is listed', () => {
    const rows = lib.reachCheckRows(q, { label: 'L', rel: PAY_REL, entry: 'onPay', stopAt: ['finish'], forbidden: (n) => n === 'signWith', mutant: sign,
      expected: ['finalize (stopped by stopAt)'], listName: 'x' });
    return rows.length === 6 && rows.every((r) => r[1]);
  }, () => JSON.stringify(lib.reachCheckRows(q, { label: 'L', rel: PAY_REL, entry: 'onPay', stopAt: ['finish'], forbidden: (n) => n === 'signWith', mutant: sign, expected: ['finalize (stopped by stopAt)'], listName: 'x' }).filter((r) => !r[1])));
  guard('boundaryRow: without the boundary the forbidden name is reached, and through it: the row holds', () =>
    lib.boundaryRow(q, { label: 'L', rel: PAY_REL, entry: 'onPay', forbidden: (n) => n === 'signWith', boundary: 'finish',
      through: (path) => path.some((step) => / finalize$/.test(step)) })[1]);
  guard('boundaryRow: a path that does not go through the boundary, or nothing forbidden at all, fails the row', () =>
    !lib.boundaryRow(q, { label: 'L', rel: PAY_REL, entry: 'onPay', forbidden: (n) => n === 'signWith', boundary: 'x', through: () => false })[1] &&
      !lib.boundaryRow(q, { label: 'L', rel: PAY_REL, entry: 'onPreview', forbidden: (n) => n === 'signWith', boundary: 'x', through: () => true })[1]);

  // Values taken from a React context
  const c = lib.createSourceQuery({ files: CTX_FILES });
  const SC = 'src/screens/Screen.tsx';
  const cr = (entry, within = null, opts = {}) => c.reach(SC, entry, { within, ...opts });
  guard('context: a member destructured from the hook is the provider\'s function of that name (signWith → readSecret), and nothing is listed', () => {
    const r = cr('onSign', 'Screen');
    const path = r.pathTo('readSecret');
    return r.has('readSecret') && r.notFollowed.length === 0 && Array.isArray(path) && path.some((p) => p.startsWith('src/wallet/WalletContext.tsx:'));
  }, () => JSON.stringify(cr('onSign', 'Screen').notFollowed));
  guard('context: a member taken under another name ({ signWith: sign }) is recorded under its own name too', () => {
    const r = cr('onSign', 'Renamed');
    return r.has('sign') && r.has('signWith') && r.has('readSecret');
  });
  guard('context: a member called on the whole value (wallet.signWith()), and one called on the hook\'s result (useWallet().signWith())', () =>
    cr('onSign', 'Whole').has('readSecret') && cr('onDirect').has('readSecret'));
  guard('context: a member written in the value itself, as an arrow function or a method, and one set to a plain name (list: listOnly)', () =>
    cr('onInline', 'Whole').has('readSecret') && cr('onMethod', 'Whole').has('readSecret') && cr('onList', 'Screen').has('listOnly'));
  guard('context: a member handed on as a value is followed, destructured (run(signWith)) or read off the value (run(wallet.signWith))', () =>
    cr('onPass', 'Screen').has('readSecret') && cr('onMember', 'Whole').has('readSecret'));
  guard('context: the whole value handed on is every function of it (run(wallet) reaches readSecret and listOnly)', () => {
    const r = cr('onAll', 'Whole');
    return r.has('readSecret') && r.has('listOnly');
  });
  guard('context: a member destructured from a const that holds the value (const { signWith: again } = wallet)', () => cr('onAgain', 'Whole').has('readSecret'));
  guard('context: the hook imported through a namespace (W.useWallet())', () => cr('onNamespace').has('readSecret'));
  guard('context: a hook that returns useContext(…) directly, with an object literal as the provider\'s value and a plain default', () =>
    cr('onAsk', 'Locked').has('readSecret'));
  guard('context: { stopAt } stops at a resolved member, by its name in the value also when it was taken under another one, and it is listed as stopped', () => {
    const r = cr('onSign', 'Screen', { stopAt: ['signWith'] });
    const renamed = cr('onItems', 'Renamed', { stopAt: ['list'] });
    return !r.has('readSecret') && r.notFollowed.some((e) => e.name === 'signWith' && e.reason === 'stopped by stopAt') &&
      cr('onItems', 'Renamed').functions.some((f) => f.endsWith(' listOnly')) && !renamed.functions.some((f) => f.endsWith(' listOnly')) && renamed.notFollowed.some((e) => e.name === 'items' && e.reason === 'stopped by stopAt');
  });
  guard('context: a member that holds no function (wallet.status.toString()) stays a place not followed', () =>
    cr('onStatus', 'Whole').notFollowed.some((e) => e.name === 'wallet.status.toString'));
  const unresolvedSign = (qq, within = 'Screen') => {
    const r = qq.reach(SC, 'onSign', { within });
    const e = r.notFollowed.find((x) => x.name === 'signWith' || x.name === 'wallet.signWith');
    return !r.has('readSecret') && Boolean(e) && (e.reason === 'unknown binding' || e.reason === 'member of an unknown object');
  };
  guard('context, not resolved: a destructured name with a default ({ signWith = fallback })', () => unresolvedSign(c, 'Defaulted'));
  guard('context, not resolved: a value held by a let', () => unresolvedSign(c, 'NotConst'));
  const variant = (from, to) => c.withOverlay({ 'src/wallet/WalletContext.tsx': CTX_WALLET.replace(from, to) });
  guard('context, not resolved: the context is exported (another file could provide it)', () =>
    unresolvedSign(variant('const WalletContext = createContext', 'export const WalletContext = createContext')));
  guard('context, not resolved: the context has two providers', () =>
    unresolvedSign(variant('function listOnly() {', 'export function Other() {\n  return <WalletContext.Provider value={{ signWith: (x: number) => x }}>{null}</WalletContext.Provider>;\n}\n\nfunction listOnly() {')));
  guard('context, not resolved: the context is used in another way (an alias could provide it)', () =>
    unresolvedSign(variant('function listOnly() {', 'export const Alias = WalletContext;\n\nfunction listOnly() {')));
  guard('context, not resolved: the provided object has a spread', () => unresolvedSign(variant('      signWith,\n      status,', '      ...extra,\n      signWith,\n      status,')));
  guard('context, not resolved: useContext is not React\'s', () =>
    unresolvedSign(variant("import React, { createContext, useCallback, useContext, useMemo } from 'react';",
      "import React, { createContext, useCallback, useMemo } from 'react';\nimport { useContext } from 'other-context';")));
  guard('context, not resolved: the default given to createContext holds a function of that name', () =>
    unresolvedSign(variant('createContext<Value | null>(null)', 'createContext<Value | null>({ signWith: (x: number) => x, status: \'\' })')));
}

// ---------------------------------------------------------------------------
// The real helper
// ---------------------------------------------------------------------------

console.log('check-source-query: the helper on in-memory fixtures');
await runChecks(real, check);

// The default instance reads the app's own sources.
check('appSource: the default query reads app/ (it finds src/ui/switch-colors.ts\'s switchColors)',
  real.appSource.findFunction('src/ui/switch-colors.ts', 'switchColors').name === 'switchColors');

// ---------------------------------------------------------------------------
// Mutants of the helper: each one must make at least one check above fail
// ---------------------------------------------------------------------------

const HERE = dirname(fileURLToPath(import.meta.url));
const HELPER = readFileSync(join(HERE, 'source-query.mjs'), 'utf8');
const MUTANT_DIR = join(HERE, `.mutants-source-query-${process.pid}`);
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
let mutantCount = 0;

async function helperMutant(from, to) {
  mkdirSync(MUTANT_DIR, { recursive: true });
  mutantCount += 1;
  const file = join(MUTANT_DIR, `m${mutantCount}-source-query.mjs`);
  writeFileSync(file, HELPER.replace(from, to));
  return import(pathToFileURL(file).href);
}

// Each mutant names the check it must break (the start of its name), so a
// mutant counts as caught only when the check written for that rule fails,
// not when some unrelated check happens to.
const MUTANTS = [
  ['a handler wrapped in useCallback is not found', 'findFunction: a handler wrapped in useCallback',
    'if (last !== null && FUNCTION_WRAPPERS.has(last)', 'if (false'],
  ['a missing function is not refused', 'findFunction: a missing function throws', 'if (found.length === 0) {', 'if (found.length < 0) {'],
  ['an ambiguous name is not refused', 'findFunction: a name defined twice', 'if (found.length > 1) {', 'if (found.length > 99) {'],
  ['{ within } is ignored', 'findFunction: { within } picks', 'if (within !== null) found = found.filter((d) => d.enclosing.includes(within));', ''],
  ['member calls lose their dotted name', 'calls: plain, member and package calls', 'return base === null ? null : `${base}.${e.name.text}`;', 'return null;'],
  ['imports are not followed', 'reach: a call moved out of the handler', 'if (imp) return resolveImport(r, imp.module, imp.imported, seen);', ''],
  ['a renamed import is recorded only as written', 'reach: a renamed package import',
    "return imp && imp.imported !== local && imp.imported !== '*' && imp.imported !== 'default' ? [imp.imported] : [];", 'return [];'],
  ['re-exports are not followed', 'reach: a re-export through a barrel file',
    'return from !== null ? resolveImport(rel, from, local, seen) : resolveName(rel, local, null, seen);', "return { kind: 'unknown' };"],
  ['a default export is not followed', 'reach: a default import is followed', "} else if (exportName === 'default') {", '} else if (false) {'],
  ['methods of an object literal are not followed', 'reach: a method of an imported object literal', "if (binding.kind === 'object') {", 'if (false) {'],
  ['functions passed on as values are not followed', 'reach: a function passed on as a value', 'if (followReferences) {', 'if (false) {'],
  ['lexical scope is ignored (every same-named function is followed)', 'reach: same-named helpers in two components',
    'return list.filter((d) => d.scope !== null && isAncestor(d.scope, site));', 'return list;'],
  ['{ stopAt } is ignored', 'reach: { stopAt }', "if (names.some((n) => stop.has(n))) skip(def, c.node, c.name, 'stopped by stopAt');",
    "if (false) skip(def, c.node, c.name, 'stopped by stopAt');"],
  ['an unresolved import is not reported', 'reach: a relative import that names no file',
    "else if (binding.kind === 'unresolved') unresolved.add(binding.module);", ''],
  ["attribute expressions are not normalized (the author's spacing is kept)", 'jsxElements: two switches written with their props reordered',
    "return printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()).replace(/\\s+/g, ' ').trim();", 'return node.getText(node.getSourceFile());'],
  ['spread attributes are dropped', 'jsxElements: two switches written with their props reordered', 'spreads.push(normalized(a.expression));', ''],
  ['.tsx files are not read', 'scanTree:', 'const SOURCE_FILE = /\\.tsx?$/;', 'const SOURCE_FILE = /\\.ts$/;'],
  ['declaration files are scanned', 'scanTree:',
    'for (const r of memory.keys()) if (r.startsWith(`${d}/`) && SOURCE_FILE.test(r) && !DECLARATION_FILE.test(r)) found.add(r);',
    'for (const r of memory.keys()) if (r.startsWith(`${d}/`) && SOURCE_FILE.test(r)) found.add(r);'],
  ['the parent element is never found', 'parentElement, jsxElementsWithin and childText',
    'if (ts.isJsxElement(p)) return elementRecord(record.rel, p.openingElement);', 'if (ts.isJsxElement(p)) return null;'],
  ['line numbers are off by one', 'findFunction: a function declaration, with its line', '.line + 1;', '.line;'],
  ['the overlay is ignored', 'overlay:', 'if (over.has(r)) text = over.get(r);', 'if (false) text = over.get(r);'],
  ['the base\'s tree is used for a file the overlay replaces', 'base:', 'if (base && !over.has(r)) return base.parse(r);', 'if (base) return base.parse(r);'],
  // What reach() does not follow, the rule that leaves places out, the audit and the module queries.
  ['this.m() is never taken for the class\'s own method', 'reach: this.run() in a method', 'if (cls === null) return null;', 'return null;'],
  ['this in a plain function is taken for a class instance', 'reach: this.run() in a method',
    "while (p && !ts.isClassLike(p) && (!isFunctionLike(p) || ts.isArrowFunction(p)) &&", "while (p && !ts.isClassLike(p) &&"],
  ['a package import is not listed as not followed', 'notFollowed: a package\'s function',
    "if (b.kind === 'package') skip(def, node, shownName, 'package import', { module: b.module });", "if (false) skip(def, node, shownName, 'package import', { module: b.module });"],
  ['a plain call of an unknown name is not listed', 'notFollowed: a call of a parameter',
    "else if (b.kind === 'unknown' && isCall) skip(", 'else if (false) skip('],
  ['a parameter is not told apart from a global', 'notFollowed: a call of a parameter',
    "if (found.kind === 'parameter') return { kind: 'parameter', ...patternSlot(found.param.name, name) };", 'if (false) return {};'],
  ['the property a destructured name was taken from is lost', 'notFollowed: a hook result renamed',
    'if (el) return { property: propertyNameText(el.propertyName ?? el.name) };', 'if (el) return {};'],
  ['a method of an unknown object is not listed', 'notFollowed: a method of a parameter',
    "skip(def, c.node, c.name, 'member of an unknown object', { binding });", 'void binding;'],
  ['a computed callee is not listed', 'notFollowed: a computed callee', "skip(def, n, `(${normalized(callee).slice(0, 60)})()`, 'computed callee');", 'void 0;'],
  ['an inline function called at once is listed as computed', 'notFollowed: a function written inline',
    '!ts.isArrowFunction(callee) && !ts.isFunctionExpression(callee)) {', 'true) {'],
  ['an object literal handed on as a value is not followed', 'reach: an object literal handed on', "if (b.kind === 'object') followMembers(def, b, step);", ''],
  ['a name in stopAt is not listed', 'notFollowed: a name in stopAt', "skip(def, c.node, c.name, 'stopped by stopAt');", 'void 0;'],
  ['reachModule starts from one statement, not the whole file', 'reachModule:', "node: sf, line: 1 }", 'node: sf.statements[sf.statements.length - 1], line: 1 }'],
  ['cannotHide ignores keepPackages', 'cannotHide 1', 'return !keepPackages.some((p) => String(entry.module).startsWith(p));', 'return true;'],
  ['cannotHide leaves out every global, fetch too', 'cannotHide 2', "if (b && b.kind === 'global' && BUILT_IN_GLOBALS.has(root)) return true;", "if (b && b.kind === 'global') return true;"],
  ['cannotHide leaves out every hook result, not only the state setter', 'cannotHide 3',
    "if (entry.reason === 'unknown binding' && b && b.kind === 'variable' && b.position === 1 && b.fromModule === 'react' &&\n      /(^|\\.)use(State|Reducer)$/.test(String(b.from))) return true;",
    "if (entry.reason === 'unknown binding' && b && b.kind === 'variable') return true;"],
  ['cannotHide leaves out every method of an unknown object', 'cannotHide 4', 'if (!definedMemberNames().has(last)) return true;', 'return true;'],
  ['reachAudit does not look at destructured properties', 'reachAudit: a forbidden property',
    'const facts = [e.module, e.binding?.property, e.binding?.from, e.binding?.init, e.binding?.module]', 'const facts = [e.module, e.binding?.from, e.binding?.init, e.binding?.module]'],
  ['reachAudit accepts new places silently', 'reachAudit: a place not in the expected list', 'const added = [...byKey.keys()].filter((k) => !want.has(k)).sort();', 'const added = [];'],
  ['reachAudit keeps stale places silently', 'reachAudit: an expected place no longer seen', 'const gone = [...want].filter((k) => !byKey.has(k)).sort();', 'const gone = [];'],
  ['the key of a place carries its line (a move would change it)', 'reachAudit: the places it could not see are keyed', 'return `${entry.name} (${how})`;', 'return `${entry.at} (${how})`;'],
  ['importClosure follows type-only imports', 'importClosure: value imports', 'if (clause.isTypeOnly) return false;', ''],
  ['importClosure does not list dynamic loads', 'importClosure: packages, dynamic', 'dynamic.push(...dynamicLoadsOf(r));', ''],
  ['namesIn sees no strings', 'namesIn:', 'strings.push({ text: n.text, line: lineOf(n) });', ''],
  ['usesOf loses the call a name is handed to', 'usesOf:', "out.push({ line, kind: 'argument', callee: dottedName(p.expression) });", "out.push({ line, kind: 'value' });"],
  ['movedCallMutants\' renamed mutant keeps the name', 'movedCallMutants: the new file sits next to the entry', "renamed: { [rel]: inject('movedCall();', useHelper), [helperRel]: helper('renamedForMutant') },",
    "renamed: { [rel]: inject('movedCall();', useHelper), [helperRel]: helper(plainName) },"],
  ['movedCallMutants\' passed mutant calls the function', 'movedCallMutants: the new file sits next to the entry', "inject('setTimeout(movedCall, 0);', useHelper)", "inject('movedCall();', useHelper)"],
  ['a variable set to a plain name does not say so', 'movedCallMutants: for a global', '...(plain ? { init: plain } : {}),', ''],
  ['scriptsNotScanned misses .cjs files', 'scriptsNotScanned:', 'const OTHER = /\\.(jsx?|mjs|cjs)$/;', 'const OTHER = /\\.(jsx?|mjs)$/;'],
  ['withCallInjected treats an expression body as a block', 'withCallInjected: a statement first', 'if (ts.isBlock(body)) edits.push(', 'if (true) edits.push('],
  // Calls through the global object, and the member names the app defines.
  ['a call rooted at the global object is left out like any other unknown method', 'cannotHide: a call rooted at the global object stays',
    "if (GLOBAL_OBJECTS.has(root) || (b && (GLOBAL_OBJECTS.has(String(b.init ?? '').split('.')[0]) || GLOBAL_OBJECTS.has(b.root)))) return false;", ''],
  ['a variable set to the global object is not taken for it', 'cannotHide: the same through a variable set to the global object',
    "GLOBAL_OBJECTS.has(String(b.init ?? '').split('.')[0]) || ", ''],
  ['the root of a call result\'s chain is not recorded', 'cannotHide: the same through a call result whose chain',
    "binding: { kind: 'call result', ...(root !== null ? { root } : {}) }", "binding: { kind: 'call result' }"],
  ['window is not a name of the global object', 'cannotHide: the same through an element access', "export const GLOBAL_OBJECTS = new Set(['globalThis', 'global', 'window', 'self']);",
    "export const GLOBAL_OBJECTS = new Set(['globalThis', 'global', 'self']);"],
  ['an element assignment (x[\'m\'] = fn) does not count as defining m', 'definedMemberNames: x.m = fn',
    "else if (left && ts.isElementAccessExpression(left) && ts.isStringLiteralLike(left.argumentExpression)) name = left.argumentExpression.text;", ''],
  ['a logical assignment (x.m ??= fn) does not count', 'definedMemberNames: x.m = fn', 'ts.SyntaxKind.QuestionQuestionEqualsToken, ', ''],
  ['a computed string key does not count', 'definedMemberNames: an object literal\'s computed string key', 'return e && ts.isStringLiteralLike(e) ? e.text : null;', 'return null;'],
  ['a destructuring default does not count', 'definedMemberNames: a destructuring default',
    'name = n.propertyName ? memberKeyText(n.propertyName) : ts.isIdentifier(n.name) ? n.name.text : null;', 'name = null;'],
  ['a class property holding a function does not count', 'definedMemberNames: a class method and a class property',
    'else if ((ts.isPropertyAssignment(n) || ts.isPropertyDeclaration(n)) && (!n.initializer || notPlain(n.initializer))) name = memberKeyText(n.name);',
    'else if (ts.isPropertyAssignment(n) && (!n.initializer || notPlain(n.initializer))) name = memberKeyText(n.name);'],
  // loadsOf and packageLoadRows
  ['loadsOf misses re-exports', 'loadsOf:', "out.push({ rel: r, line: lineOf(st), module: st.moduleSpecifier.text, how: 'export from' });", ''],
  ['loadsOf leaves out an import whose names are all marked type', 'loadsOf:',
    "if (ts.isImportDeclaration(st) && ts.isStringLiteralLike(st.moduleSpecifier) && !(st.importClause && st.importClause.isTypeOnly)) {",
    "if (ts.isImportDeclaration(st) && ts.isStringLiteralLike(st.moduleSpecifier) && isValueImport(st)) {"],
  ['loadsOf misses import = require', 'loadsOf:', "how: 'import =' });", "how: 'import =' }) && out.pop();"],
  ['loadsOf misses dynamic loads', 'loadsOf:', 'for (const d of dynamicLoadsOf(r)) out.push(', 'for (const d of []) out.push('],
  ['packageLoadRows misses a path inside the package', 'packageLoadRows: a second loader', '(l) => l.module === pkg || l.module.startsWith(`${pkg}/`)', '(l) => l.module === pkg'],
  ['packageLoadRows does not look for loads by a computed name', 'packageLoadRows: a second loader', 'computed.length === 0 && scripts.length === 0', 'scripts.length === 0'],
  ['packageLoadRows\' mutants never change the tree', 'packageLoadRows: the files that load a package', 'loaders(q.withOverlay({ [NEW]: text }))', 'loaders(q)'],
  // forbiddenFile, several mutant calls, stopAt, boundaryRow
  ['reachAudit ignores forbiddenFile', 'reachAudit: forbiddenFile', 'if (!forbiddenFile(rel)) continue;', 'continue;'],
  ['reachCheckRows uses only the first of several mutant calls', 'reachCheckRows: a list of mutant calls', 'const specs = Array.isArray(mutant) ? mutant : [mutant];',
    'const specs = [Array.isArray(mutant) ? mutant[0] : mutant];'],
  ['reachCheckRows does not use forbiddenFile for its mutants', 'reachCheckRows: forbiddenFile is used for the mutants',
    'caught = reachAudit(run(q.withOverlay(overlay)), { forbidden, forbiddenFile }).hits.length > 0;', 'caught = reachAudit(run(q.withOverlay(overlay)), { forbidden }).hits.length > 0;'],
  ['reachCheckRows ignores stopAt', 'reachCheckRows: { stopAt } is a boundary', 'qq.reach(rel, entry, { within, stopAt })', 'qq.reach(rel, entry, { within })'],
  ['boundaryRow passes when nothing forbidden is reached at all', 'boundaryRow: a path that does not go through', 'hits.length > 0 && bad.length === 0,', 'bad.length === 0,'],
  ['boundaryRow does not look at the path', 'boundaryRow: a path that does not go through', 'const bad = hits.filter((n) => !through(r.pathTo(n) ?? []));', 'const bad = [];'],
  // Values taken from a React context
  ['a destructured context member is not resolved', 'context: a member destructured from the hook',
    'const fns = cb !== null && cb.property !== null ? contextMember(cb.value, cb.property) : null;', 'const fns = null;'],
  ['a member called on the whole context value is not resolved', 'context: a member called on the whole value',
    'const fns = cb !== null && cb.property === null ? contextMember(cb.value, parts[1]) : null;', 'const fns = null;'],
  ['a member called on the hook\'s result is not resolved', 'context: a member called on the whole value', 'const fromHook = contextMemberOfHookCall(def.rel, c.node);', 'const fromHook = null;'],
  ['a context member handed on as a value is not followed', 'context: a member handed on as a value', 'const viaContext = contextReference(def.rel, ref);', 'const viaContext = null;'],
  ['the whole context value handed on follows nothing', 'context: the whole value handed on', 'for (const prop of cb.value.object.properties) {', 'for (const prop of []) {'],
  ['a member destructured from a const that holds the value is not resolved', 'context: a member destructured from a const',
    'const whole = contextBindingOf(rel, init.text, d.decl, depth + 1);', 'const whole = null;'],
  ['the provider\'s useMemo is not unwrapped', 'context: a member destructured from the hook',
    "if (v && ts.isCallExpression(v) && isReactExport(rel, dottedName(v.expression), 'useMemo') && v.arguments.length > 0) {", 'if (false) {'],
  ['a method written in the provided value is not found', 'context: a member written in the value itself',
    'if (ts.isMethodDeclaration(p) && p.body) return [makeDef(rel, `${label}.${prop}`, p, p, [])];', ''],
  ['a resolved context member is not stopped by stopAt', 'context: { stopAt } stops at a resolved member',
    'const names = [c.name, ...originalNames(def.rel, c.name), ...viaContext,', 'const names = [c.name, ...originalNames(def.rel, c.name),'],
  ['a destructured name with a default is resolved', 'context, not resolved: a destructured name with a default',
    'if (!el || el.initializer || el.dotDotDotToken) return null;', 'if (!el) return null;'],
  ['a value held by a let is resolved', 'context, not resolved: a value held by a let',
    "if (d.kind !== 'variable' || !d.decl || !d.decl.initializer || !(d.list.flags & ts.NodeFlags.Const)) return null;",
    "if (d.kind !== 'variable' || !d.decl || !d.decl.initializer) return null;"],
  ['an exported context is resolved', 'context, not resolved: the context is exported',
    'if (st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return fail(`${ctxName} is exported`);', ''],
  ['a context with two providers is resolved', 'context, not resolved: the context has two providers', 'if (providers.length !== 1)', 'if (providers.length < 1)'],
  ['a context used in another way is resolved', 'context, not resolved: the context is used in another way',
    'otherUse = `${ctxName} is used in another way at line ${lineOf(n)}`;\n        return false;', 'return true;'],
  ['a provided object with a spread is resolved', 'context, not resolved: the provided object has a spread',
    "if (v.properties.some((p) => ts.isSpreadAssignment(p))) return fail('the provided object has a spread');", ''],
  ['useContext from any package is taken for React\'s', 'context, not resolved: useContext is not React',
    "if (parts.length === 1) return imports(rel).some((i) => i.local === parts[0] && i.module === 'react' && i.imported === exported && !i.typeOnly);",
    'if (parts.length === 1) return true;'],
  ['a default value that holds a function of that name is ignored', 'context, not resolved: the default given to createContext',
    'if (value.fallback && mayHoldFunction(value.fallback, prop)) return null;', ''],
];

console.log('');
console.log('check-source-query: mutants of the helper');
for (const [label, expected, from, to] of MUTANTS) {
  // A mutation that was not made proves nothing: a missing anchor fails here.
  if (!HELPER.includes(from)) {
    check(`mutant caught: ${label}`, false, `mutation anchor not found in source-query.mjs: ${from}`);
    continue;
  }
  const failing = [];
  let loadError = null;
  try {
    const lib = await helperMutant(from, to);
    await runChecks(lib, (name, ok) => {
      if (!ok) failing.push(name);
    });
  } catch (e) {
    // A mutant that does not even load, or that breaks the run itself, says nothing about the rule it was meant to break.
    loadError = String(e && e.message);
  }
  check(`mutant caught: ${label} (by "${expected}…")`, loadError === null && failing.some((name) => name.startsWith(expected)),
    loadError !== null ? `the mutant did not run: ${loadError}` : `failing: ${JSON.stringify(failing)}`);
}

console.log('');
console.log(`check-source-query: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
