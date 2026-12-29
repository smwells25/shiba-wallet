// Entirely OFFLINE: the self-test of scripts/source-query.mjs, the helper that
// lets a check ask about the app's source by structure instead of by exact
// text.
//
// The checks of the helper's rules run against small source texts written
// below (in-memory trees: a screen, a few wallet modules, a barrel file), so
// they say what the helper does and not what the app holds. The fixtures plant
// the situations the helper exists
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
// usesOf, withCallInjected, movedCallMutants) answer as documented. Further
// trees hold a module that re-exports in every form (findExported), two string
// tables in the shape of src/i18n/en.ts and es.ts (catalogText and its
// inverses), and styles written in every form the app writes them (the style
// and colour scans).
//
// A second part runs the newer queries on the app's own tree, where the app
// itself is the reference: findExported against findFunction on aa.ts and a
// real re-export in recovery.ts; catalogText against the app's own lookup
// (src/i18n/index.ts, loaded under Node) for every key in both languages; the
// style scans against a plain text search. It also pins the BASELINE of style
// and colour literals (scripts/fixtures/style-literals-baseline.json): each
// count by property must equal the file, so a literal added anywhere in scope
// fails, and a slice that removes literals lowers the file on purpose:
//
//   node scripts/check-source-query.mjs --style-summary          (prints the scans, by property and value)
//   node scripts/check-source-query.mjs --lower-style-baseline   (writes the counts found now; refuses a rise
//                                                                 unless --allow-rise is given too)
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
import ts from 'typescript';
import { check, failed, passed } from './harness.mjs';
import * as real from './source-query.mjs';
import * as I18N from '../src/i18n/index.ts';
import { en as EN_TABLE } from '../src/i18n/en.ts';
import { es as ES_TABLE } from '../src/i18n/es.ts';

// ---------------------------------------------------------------------------
// The baseline of the style literals, and the two commands that read it
// ---------------------------------------------------------------------------

// The scope of the baseline. Sizes: the app's code outside src/ui and src/theme-tokens.ts, the homes of the shared
// components and the tokens, where literals belong. Colours: the app's code outside src/theme-palette.ts, the
// palette. Changing a scope is a change of the rule and is reviewed as one.
const STYLE_SCOPE = { paths: ['src', 'App.tsx', 'index.ts'], exclude: ['src/ui', 'src/theme-tokens.ts'] };
const COLOUR_SCOPE = { paths: ['src', 'App.tsx', 'index.ts'], exclude: ['src/theme-palette.ts'] };
const STYLE_BASELINE_FILE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'style-literals-baseline.json');
const LOWER_COMMAND = 'run `node scripts/check-source-query.mjs --lower-style-baseline` in app/, which rewrites scripts/fixtures/style-literals-baseline.json';

/** The source files of a scope: its folders and files, less its exclusions. */
function scopeFiles(q, scope) {
  const out = new Set();
  for (const p of scope.paths) for (const f of /\.tsx?$/.test(p) ? (q.exists(p) ? [p] : []) : q.scanTree(p)) out.add(f);
  return [...out].filter((f) => !scope.exclude.some((x) => f === x || f.startsWith(`${x}/`))).sort();
}

/** The counts the baseline pins: style literals by property, colour literals by property ('(none)' for a colour text that is no property's value). */
function styleCounts(q) {
  const byProperty = (rows) => {
    const out = {};
    for (const r of rows) out[r.property ?? '(none)'] = (out[r.property ?? '(none)'] ?? 0) + 1;
    return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
  };
  return {
    sizes: byProperty(q.styleLiterals(STYLE_SCOPE.paths, { exclude: STYLE_SCOPE.exclude })),
    colours: byProperty(q.colourLiterals(COLOUR_SCOPE.paths, { exclude: COLOUR_SCOPE.exclude })),
  };
}

// `--style-summary` prints what the scans find, by property and by value; `--lower-style-baseline` writes the counts
// found now into the baseline file, and refuses when a count would rise unless `--allow-rise` is given too (a rise is
// a deliberate decision of the reviewer, never a side effect). Neither runs the checks.
if (process.argv.includes('--style-summary') || process.argv.includes('--lower-style-baseline')) {
  const q = real.appSource;
  console.log(`Style literals of ${STYLE_SCOPE.paths.join(', ')}, outside ${STYLE_SCOPE.exclude.join(' and ')}:`);
  console.log(real.literalSummaryText(real.literalSummary(q.styleLiterals(STYLE_SCOPE.paths, { exclude: STYLE_SCOPE.exclude }))));
  console.log('');
  console.log(`Colour literals of ${COLOUR_SCOPE.paths.join(', ')}, outside ${COLOUR_SCOPE.exclude.join(' and ')}:`);
  console.log(real.literalSummaryText(real.literalSummary(q.colourLiterals(COLOUR_SCOPE.paths, { exclude: COLOUR_SCOPE.exclude }))));
  if (process.argv.includes('--lower-style-baseline')) {
    const now = styleCounts(q);
    const was = JSON.parse(readFileSync(STYLE_BASELINE_FILE, 'utf8'));
    const rises = ['sizes', 'colours'].flatMap((part) => Object.entries(now[part]).filter(([k, n]) => n > (was[part][k] ?? 0)).map(([k, n]) => `${part} ${k}: ${was[part][k] ?? 0} -> ${n}`));
    if (rises.length > 0 && !process.argv.includes('--allow-rise')) {
      console.log(`\nNOT WRITTEN: these counts would rise (give --allow-rise as well to write them on purpose): ${rises.join('; ')}`);
      process.exit(1);
    }
    writeFileSync(STYLE_BASELINE_FILE, `${JSON.stringify({ about: was.about, sizes: now.sizes, colours: now.colours }, null, 2)}\n`);
    console.log(`\nWritten: ${STYLE_BASELINE_FILE}${rises.length > 0 ? ` (with rises: ${rises.join('; ')})` : ''}`);
  }
  process.exit(0);
}
const STYLE_BASELINE = JSON.parse(readFileSync(STYLE_BASELINE_FILE, 'utf8'));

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
  // A hook whose value the helper cannot see: it hands out what another function made (an object literal returned
  // by the hook itself would be resolved, see the tree of hooks that make their value below).
  'src/wallet/runner.ts': `export function useRunner() {\n  return makeRunner();\n}\nfunction makeRunner() {\n  return { run: () => 1 };\n}\n`,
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

// A tree for functions that make the value they hand out: a hook that returns
// an object literal (as useI18n does), a factory called with no arguments at
// the top of a file (as createDefaultEndpointResolver is), and three shapes
// the helper does not take for that. The checks follow calls only
// ({ followReferences: false }) where a member's function is also named in
// the hook's own body, so that they show the member resolved, not the body.
const MADE_HOOK = `import { useSyncExternalStore } from 'react';
import { translate, current, subscribe } from './strings';

export function useStrings() {
  const language = useSyncExternalStore(subscribe, current, current);
  return {
    language,
    t: translate,
    shout: (s: string) => translate(s),
    method() {
      return translate('m');
    },
  };
}
export function useTwice(flag: boolean) {
  if (flag) return { t: translate };
  return { t: translate };
}
export function useSpread() {
  return { ...extra, t: translate };
}
export function useHeld() {
  const value = { t: translate };
  return value;
}
const extra = {};
`;

const MADE_SCREEN = `import { useStrings, useTwice, useSpread, useHeld } from '../i18n/strings-hook';
import { createCounter } from '../wallet/counter';

const counter = createCounter();

export function Words() {
  const { t } = useStrings();
  const onSay = () => t('hello');
  return null;
}
export function Whole() {
  const s = useStrings();
  const onSay = () => s.t('hello');
  const onShout = () => s.shout('hello');
  const onMethod = () => s.method();
  return null;
}
export const onDirect = () => useStrings().t('x');
export function onCount() {
  return counter.bump();
}
export function Twice() {
  const { t } = useTwice();
  const onSay = () => t('x');
  return null;
}
export function Spread() {
  const { t } = useSpread();
  const onSay = () => t('x');
  return null;
}
export function Held() {
  const { t } = useHeld();
  const onSay = () => t('x');
  return null;
}
`;

const MADE_FILES = {
  'src/i18n/strings-hook.ts': MADE_HOOK,
  'src/i18n/strings.ts': `import { readSecret } from '../wallet/secret';\nexport function translate(s: string) {\n  return readSecret(s.length);\n}\nexport function current() {\n  return 'en';\n}\nexport function subscribe() {\n  return current;\n}\n`,
  'src/wallet/counter.ts': `import { readSecret } from './secret';\nexport function createCounter() {\n  let n = 0;\n  return {\n    bump() {\n      n += 1;\n      return readSecret(n);\n    },\n    peek: () => n,\n  };\n}\n`,
  'src/wallet/secret.ts': `export function readSecret(x: number) {\n  return x;\n}\n`,
  'src/screens/Made.tsx': MADE_SCREEN,
};

// A tree for a provider composed of hooks: a hook called with an object of
// what it needs (`useParts({ save, setCount, other })`) returns the closures
// it makes, which call what they were given. The checks follow a member
// taken from the hook into the closure and on into what the call passed, a
// parameter handed on as a value, a state setter handed to the hook (React's
// setter, as when it is used where it is made), and a value the helper cannot
// see (listed, described as what made it); the overlays below make the
// parameters unresolvable (the hook handed on as a value, its file imported
// as a namespace, a second call passing something unseen).
const COMPOSED_HOOK = `import { useCallback } from 'react';

export function useParts({ save, setCount, other }: { save: (n: number) => number; setCount: (n: number) => void; other: () => number }) {
  const go = useCallback(() => save(1), [save]);
  const later = useCallback(() => setTimeout(save, 0), [save]);
  const bump = useCallback(() => setCount(2), [setCount]);
  const poke = useCallback(() => other(), [other]);
  return { go, later, bump, poke };
}

export function makeParts({ save }: { save: (n: number) => number }) {
  const go = () => save(1);
  return { go };
}
`;

const COMPOSED_SCREEN = `import { useCallback, useState } from 'react';
import { makeParts, useParts } from '../hooks/parts';
import { readSecret } from '../wallet/secret';
import { makeOther } from '../wallet/other';

export function Composed() {
  const [count, setCount] = useState(0);
  const save = useCallback((n: number) => readSecret(n + count), [count]);
  const other = makeOther();
  const { go, later, bump, poke } = useParts({ save, setCount, other });
  const onGo = () => go();
  const onLater = () => later();
  const onBump = () => bump();
  const onPoke = () => poke();
  const { go: goMade } = makeParts({ save });
  const onMade = () => goMade();
  return null;
}
`;

const COMPOSED_FILES = {
  'src/hooks/parts.ts': COMPOSED_HOOK,
  'src/screens/Composed.tsx': COMPOSED_SCREEN,
  'src/wallet/other.ts': `export function makeOther() {\n  return () => 0;\n}\n`,
  'src/wallet/secret.ts': `export function readSecret(x: number) {\n  return x;\n}\n`,
};

// A tree for elements wrapped by a component of their own file: wrappers that
// can be seen through (children destructured or read off props, placed in an
// element or at the top, a wrapper inside a wrapper, and one whose own tree
// places its children inside another wrapper below an element of its own) and
// wrappers that cannot (children placed twice or counted, props handed on
// whole, no props, a rest element named children, a component that wraps
// itself), an element given in an attribute, and an imported component, which
// is not a wrapper of this file.
const WRAP = `import { Text, View } from 'react-native';
import { Card } from '../ui/Card';

function Group({ children }: { children: React.ReactNode }) {
  return (
    <View testID="group" accessible accessibilityLabel="group">
      <Text>title</Text>
      <View testID="holder">{children}</View>
    </View>
  );
}
const Plain = (props: { children: React.ReactNode }) => <View testID="plain">{props.children}</View>;
function Bare({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
function Twice({ children }: { children: React.ReactNode }) {
  return <View>{children}{children}</View>;
}
function Counted({ children }: { children: React.ReactNode }) {
  return <View>{React.Children.count(children)}</View>;
}
function Whole(props: { children: React.ReactNode }) {
  return <View {...props} />;
}
function Nothing() {
  return <View />;
}
function Nested({ children }: { children: React.ReactNode }) {
  return <Group>{children}</Group>;
}
function Header({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return <View testID="header">{title}{children}</View>;
}
function Self({ children }: { children: React.ReactNode }) {
  return <Self>{children}</Self>;
}
function Section({ children }: { children: React.ReactNode }) {
  return (
    <View testID="section">
      <Group>{children}</Group>
    </View>
  );
}
function Rest({ title, ...children }: { title: string; children?: React.ReactNode }) {
  return <View testID="rest">{title}{children}</View>;
}

export function Wrapped() {
  return (
    <View testID="outer">
      <Group>
        <Text testID="a">a</Text>
      </Group>
      <Plain><Text testID="b">b</Text></Plain>
      <Bare><Text testID="c">c</Text></Bare>
      <Twice><Text testID="d">d</Text></Twice>
      <Counted><Text testID="e">e</Text></Counted>
      <Whole><Text testID="f">f</Text></Whole>
      <Nothing><Text testID="g">g</Text></Nothing>
      <Nested><Text testID="h">h</Text></Nested>
      <Header title={<Text testID="i">i</Text>}><Text testID="j">j</Text></Header>
      <Card><Text testID="k">k</Text></Card>
      <Self><Text testID="l">l</Text></Self>
      <View testID="around">
        <Section><Text testID="m">m</Text></Section>
      </View>
      <Rest title="t"><Text testID="n">n</Text></Rest>
    </View>
  );
}
`;

const WRAP_FILES = {
  'src/screens/Wrapped.tsx': WRAP,
  'src/ui/Card.tsx': `import { View } from 'react-native';\nexport function Card({ children }: { children: React.ReactNode }) {\n  return <View>{children}</View>;\n}\n`,
};

// A fourth tree for findExported: a module (aa.ts) that defines some of its
// exports and re-exports the others in every form, the files behind it, and
// barrels around it (two hops, a cycle, a diamond, a default export).
const EXP_AA = `import { moved as movedLocal } from './aa-moved';
import { notReexported } from './aa-quote';
export { submit } from './aa-submit';
export { quote as priceQuote } from './aa-quote';
export { partFn } from './parts/aa-part';
export * from './aa-star';
export * from './aa-star2';
export { movedLocal as moved };
export { pkgThing } from 'some-package';
export { lostThing } from './aa-lost';
export * as quotes from './aa-quote';
export function local() {
  return helperOnly();
}
function hidden() {
  return 2;
}
function helperOnly() {
  return notReexported();
}
export const vaultObject = { read() {} };
export class Engine {}
export function twice(): void {}
export function twice(): void {}
export function shadowed() {
  return 1;
}
export function holder() {
  function shadowed() {
    return 2;
  }
  return shadowed();
}
`;

const EXP_FILES = {
  'src/wallet/aa.ts': EXP_AA,
  'src/wallet/aa-submit.ts': `import { signWith } from './keys';\nexport function submit() {\n  return signWith(1);\n}\n`,
  'src/wallet/keys.ts': `export function signWith(x: number) {\n  return x;\n}\n`,
  'src/wallet/aa-quote.ts': `export const quote = () => 1;\nexport function notReexported() {\n  return 0;\n}\n`,
  'src/wallet/aa-star.ts': `export function starred() {\n  return secret();\n}\nexport function dup() {}\nfunction secret() {}\nexport { starred as starAlias };\n`,
  'src/wallet/aa-star2.ts': `export function dup() {}\n`,
  'src/wallet/aa-moved.ts': `export function moved() {\n  return 3;\n}\n`,
  'src/wallet/parts/aa-part.ts': `export function partFn() {\n  return 4;\n}\n`,
  'src/wallet/barrel.ts': `export * from './aa';\n`,
  'src/wallet/cyc-a.ts': `export * from './cyc-b';\n`,
  'src/wallet/cyc-b.ts': `export * from './cyc-a';\n`,
  'src/wallet/dia.ts': `export * from './aa-star';\nexport * from './dia-b';\nexport * from './dia-c';\n`,
  'src/wallet/dia-c.ts': `export { starAlias as starred } from './aa-star';\n`,
  'src/wallet/reexp-hidden.ts': `import { hiddenThere } from './aa-hidden';\nexport { hiddenThere };\n`,
  'src/wallet/aa-hidden.ts': `function hiddenThere() {\n  return 7;\n}\nexport const other = 1;\n`,
  'src/wallet/dia-b.ts': `export * from './aa-star';\n`,
  'src/wallet/def.ts': `export default function main() {\n  return 5;\n}\n`,
  'src/wallet/def2.ts': `import main from './def';\nexport default main;\n`,
  'src/wallet/pkgstar.ts': `export * from 'pkg-star';\nexport * from './aa-moved';\n`,
  'src/wallet/localwins.ts': `export * from './aa-star';\nexport function starred() {\n  return 6;\n}\n`,
};

// A fifth tree for the string tables: an English and a Spanish table in the
// shape of src/i18n/en.ts and es.ts.
const CAT_EN = `/** The English table. */
export const en = {
  // ---- a section ----
  'common.cancel': 'Cancel',
  'inbox.link': 'Inbox ({count} unread)',
  'pair.twice': '{a} and {a} again, then {b}',
  'only.english': 'Only in English',
  'quote.escaped': 'It\\'s "here"',
  same1: 'Same',
  'same.two': 'Same',
  'empty.spanish': 'Not empty',
} as const;
`;
const CAT_ES = `import type { StringId } from './index.ts';

export const es: Readonly<Partial<Record<StringId, string>>> = {
  'common.cancel': 'Cancelar',
  'inbox.link': 'Bandeja ({count} sin leer)',
  'pair.twice': '{a} y {a} otra vez, luego {b}',
  'quote.escaped': 'Está "aquí"',
  same1: 'Igual',
  'same.two': 'Igual',
  'empty.spanish': '',
};
`;
const CAT_FILES = { 'src/i18n/en.ts': CAT_EN, 'src/i18n/es.ts': CAT_ES };

// A sixth tree for the style scans: styles in every form the app writes them,
// with things that must not be counted beside them.
const STYLED = `import { createElement } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';

export function Styled({ big, theme }: { big: boolean; theme: { lh: number; c: string } }) {
  return (
    <View style={[styles.box, { gap: 8, padding: big ? 12 : 16 }]}>
      <Text style={{ fontSize: 13, color: '#ff0000', lineHeight: theme.lh }}>x</Text>
      <ActivityIndicator color="white" size="large" />
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }} />
      <Text style={{ color: big ? theme.c : 'transparent', margin: theme.lh * 2 }}>y</Text>
    </View>
  );
}

const header = { marginTop: -4, fontWeight: '600' as const };
const styles = StyleSheet.create({
  box: { borderRadius: 10, paddingHorizontal: 12, backgroundColor: 'rgba(0, 0, 0, 0.5)', borderWidth: 1 },
  title: { fontSize: 18, fontWeight: 'bold', margin: 0, 'marginTop': 2 },
});
export const Created = () => createElement(Text, { style: [styles.title, { fontSize: 11 }] }, 'x');
type Look = { color: '#123456'; fontSize: 99 };
const notAColour = 'issue #12';
const brand = ['#f7931a', 'hsl(30, 50%, 50%)'];
// fontSize: 77 in a comment, and color: '#abcdef'
export { header, brand, notAColour };
`;
const STY_FILES = {
  'src/screens/Styled.tsx': STYLED,
  'src/ui/Kept.tsx': `import { StyleSheet } from 'react-native';\nexport const s = StyleSheet.create({ a: { fontSize: 15, color: '#fff' } });\n`,
  'src/theme-tokens.ts': `export const type = { body: { fontSize: 15 } };\n`,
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

  // An element wrapped by a component of its own file
  const w = lib.createSourceQuery({ files: WRAP_FILES });
  const WR = 'src/screens/Wrapped.tsx';
  /** The element <Text testID="id"> of Wrapped.tsx. */
  const marked = (id) => w.jsxElements(WR, 'Text').find((el) => el.text('testID') === id);
  /** The chain of parents of a marked text, through local wrappers, each as its testID or tag (and "opaque" when it is one). */
  const chain = (id) => {
    const out = [];
    for (let p = w.parentElement(marked(id), { throughLocal: true }); p; p = p.opaque ? null : w.parentElement(p, { throughLocal: true })) {
      out.push(`${p.text('testID') ?? p.tag}${p.opaque ? ' (opaque)' : ''}`);
    }
    return out.join(' > ');
  };
  guard('localWrapper: a component of the file that places {children} once is found with the element that holds them (destructured, or props.children); a tag of no function of the file is not one', () => {
    const g = w.localWrapper(WR, 'Group');
    const p = w.localWrapper(WR, 'Plain');
    return g && g.why === null && g.holder.text('testID') === 'holder' && g.line === lineIn(WRAP, 'function Group') &&
      p && p.why === null && p.holder.text('testID') === 'plain' && w.localWrapper(WR, 'Card') === null && w.localWrapper(WR, 'View') === null;
  }, () => JSON.stringify([w.localWrapper(WR, 'Group'), w.localWrapper(WR, 'Plain')]));
  guard('localWrapper: a component that places its children at the top of what it returns has no holding element', () => {
    const b = w.localWrapper(WR, 'Bare');
    return b && b.why === null && b.holder === null;
  });
  guard('localWrapper: a component that places its children twice, uses them in another way, hands its props on whole, or takes no props, says why it cannot be seen through', () =>
    /places its children 2 times/.test(w.localWrapper(WR, 'Twice')?.why) && /uses its children other than as \{children\}/.test(w.localWrapper(WR, 'Counted')?.why) &&
      /hands its props on whole/.test(w.localWrapper(WR, 'Whole')?.why) && /takes no props/.test(w.localWrapper(WR, 'Nothing')?.why),
  () => JSON.stringify(['Twice', 'Counted', 'Whole', 'Nothing'].map((t) => w.localWrapper(WR, t)?.why)));
  guard('parentElement { throughLocal }: an element inside a local wrapper has for parent the element that holds {children}, then the wrapper\'s own tree, then the element around the wrapper; without it, the wrapper', () =>
    chain('a') === 'holder > group > outer' && w.parentElement(marked('a')).tag === 'Group' &&
      w.parentElement(marked('a'), { throughLocal: true }).usedAt.map((u) => u.tag).join() === 'Group',
  () => chain('a'));
  guard('parentElement { throughLocal }: through props.children, through a wrapper that places its children at its top, and through a wrapper inside a wrapper', () =>
    chain('b') === 'plain > outer' && chain('c') === 'outer' && chain('h') === 'holder > group > outer',
  () => JSON.stringify([chain('b'), chain('c'), chain('h')]));
  guard('parentElement { throughLocal }: a wrapper it cannot see through, or one given the element in an attribute, is the parent, marked opaque with the reason', () => {
    const op = (id) => w.parentElement(marked(id), { throughLocal: true });
    return /places its children 2 times/.test(op('d').opaque) && /other than as \{children\}/.test(op('e').opaque) && /hands its props on whole/.test(op('f').opaque) &&
      /takes no props/.test(op('g').opaque) && /given to it in an attribute/.test(op('i').opaque) && op('i').tag === 'Header' && chain('j') === 'header > outer';
  }, () => JSON.stringify(['d', 'e', 'f', 'g', 'i'].map((id) => w.parentElement(marked(id), { throughLocal: true })?.opaque)));
  guard('parentElement { throughLocal }: an imported component is an element as before (not opaque), and a component that wraps itself ends as opaque', () =>
    chain('k') === 'Card > outer' && /wrap each other more than 8 deep/.test(w.parentElement(marked('l'), { throughLocal: true }).opaque),
  () => JSON.stringify([chain('k'), w.parentElement(marked('l'), { throughLocal: true })?.opaque]));
  guard('parentElement { throughLocal }: leaving a wrapper used inside another wrapper\'s own tree goes on in that tree, then outside it (holder > group > section > around > outer)', () =>
    chain('m') === 'holder > group > section > around > outer',
  () => chain('m'));
  guard('localWrapper: a component whose children are a rest element ({ title, ...children }) does not take its children by name and is the parent, marked opaque', () => {
    const p = w.parentElement(marked('n'), { throughLocal: true });
    return /does not take its children by name/.test(w.localWrapper(WR, 'Rest')?.why) && p.tag === 'Rest' && /does not take its children by name/.test(p.opaque);
  }, () => JSON.stringify([w.localWrapper(WR, 'Rest'), w.parentElement(marked('n'), { throughLocal: true })?.opaque]));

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

  // importRuleRows
  const iq = lib.createSourceQuery({ files: {
    'src/wallet/prov.tsx': "import { Alert } from 'react-native';\nimport type { Thing } from '../components/Sheet';\nimport { Host, type HostProps } from '../components/Host';\nexport const a = [Alert, Host];\n",
    'src/wallet/plain.ts': "import { a } from './prov';\nexport const y = a;\n",
    'src/components/Sheet.tsx': 'export type Thing = 1;\nexport const Mutant = 1;\n',
    'src/components/Host.tsx': 'export const Host = 1;\nexport type HostProps = 1;\n',
    'src/theme.ts': 'export const useTheme = 1;\n',
  } });
  const RULE_ALLOWED = [
    { file: 'src/wallet/prov.tsx', module: 'react-native', names: ['Alert'], why: 'fixture' },
    { file: 'src/wallet/prov.tsx', module: '../components/Sheet', names: ['type Thing'], why: 'fixture' },
    { file: 'src/wallet/prov.tsx', module: '../components/Host', names: ['Host', 'type HostProps'], why: 'fixture' },
  ];
  const ruleRows = (qq, allowed = RULE_ALLOWED) => lib.importRuleRows(qq, { label: 'R', dir: 'src/wallet',
    from: { packages: ['react-native'], folders: ['src/components'], files: ['src/theme.ts'] }, allowed });
  guard('importRuleRows: the names taken are the named exceptions, each is still taken, nothing is loaded by a computed name, and the seven mutants are caught', () => {
    const rows = ruleRows(iq);
    return rows.length === 10 && rows.every((r) => r[1]);
  }, () => JSON.stringify(ruleRows(iq).filter((r) => !r[1])));
  guard('importRuleRows: an unlisted name fails the first row; an exception no longer taken fails the second; a load by a computed name fails the third', () => {
    const unlisted = ruleRows(iq.withOverlay({ 'src/wallet/plain.ts': "import { useTheme } from '../theme';\nexport const y = useTheme;\n" }));
    const stale = ruleRows(iq, [...RULE_ALLOWED, { file: 'src/wallet/plain.ts', module: 'react-native', names: ['View'], why: 'fixture' }]);
    const computed = ruleRows(iq.withOverlay({ 'src/wallet/plain.ts': 'export const f = (n: string) => import(n);\n' }));
    return !unlisted[0][1] && unlisted[1][1] && unlisted[0][2].includes('src/wallet/plain.ts:1 useTheme from ../theme') &&
      stale[0][1] && !stale[1][1] && stale[1][2] === 'src/wallet/plain.ts | react-native | View' && computed[0][1] && !computed[2][1];
  });
  guard('importRuleRows: a type-only name, a re-export, import(), require() and a bare import are each named by how they are taken', () => {
    const rows = ruleRows(iq.withOverlay({ 'src/wallet/plain.ts': "import type { Thing } from '../components/Sheet';\nimport '../theme';\nexport { Host } from '../components/Host';\nexport const l = () => import('../components/Sheet');\nexport const r = () => require('react-native');\n" }));
    const d = rows[0][2];
    return !rows[0][1] && ['type Thing from ../components/Sheet', '(loaded) from ../theme', 'export Host from ../components/Host', 'import() from ../components/Sheet', 'require() from react-native']
      .every((x) => d.includes(x));
  }, () => JSON.stringify(ruleRows(iq.withOverlay({ 'src/wallet/plain.ts': "import type { Thing } from '../components/Sheet';\nimport '../theme';\nexport { Host } from '../components/Host';\nexport const l = () => import('../components/Sheet');\nexport const r = () => require('react-native');\n" }))[0]));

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

  // Values made by the function that hands them out (a hook such as useI18n, a factory)
  const m = lib.createSourceQuery({ files: MADE_FILES });
  const MD = 'src/screens/Made.tsx';
  const callsOnly = (entry, within = null) => m.reach(MD, entry, { within, followReferences: false });
  guard('made value: a member destructured from a hook that returns an object literal (const { t } = useStrings(); t()) is the function the literal names (translate → readSecret), followed with calls only, and nothing is listed', () => {
    const r = callsOnly('onSay', 'Words');
    const path = r.pathTo('readSecret');
    return r.has('readSecret') && r.has('translate') && m.reach(MD, 'onSay', { within: 'Words' }).notFollowed.length === 0 &&
      Array.isArray(path) && path.some((p) => p.startsWith('src/i18n/strings.ts:'));
  }, () => JSON.stringify(m.reach(MD, 'onSay', { within: 'Words' }).notFollowed));
  guard('made value: a member called on the whole value (s.t()), one written in the literal as an arrow function (s.shout(), named useStrings.shout) or a method (s.method()), and one called on the hook\'s result (useStrings().t())', () =>
    callsOnly('onSay', 'Whole').has('readSecret') && callsOnly('onShout', 'Whole').functions.some((f) => f.endsWith(' useStrings.shout')) &&
      callsOnly('onShout', 'Whole').has('readSecret') && callsOnly('onMethod', 'Whole').has('readSecret') && callsOnly('onDirect').has('readSecret'),
  () => JSON.stringify(callsOnly('onShout', 'Whole').functions));
  guard('made value: a factory called with no arguments at the top of the file (const counter = createCounter(); counter.bump()) is followed into the closure it returns, which nothing else reaches', () => {
    const r = m.reach(MD, 'onCount');
    return r.has('readSecret') && r.functions.some((f) => f.endsWith(' createCounter.bump')) && !r.notFollowed.some((e) => e.name === 'counter.bump');
  }, () => JSON.stringify(m.reach(MD, 'onCount').notFollowed));
  const unresolvedT = (within) => {
    const r = callsOnly('onSay', within);
    const e = r.notFollowed.find((x) => x.name === 't');
    return !r.has('readSecret') && Boolean(e) && e.reason === 'unknown binding' && e.binding.property === 't';
  };
  guard('made value, not resolved: a function with more than one return', () => unresolvedT('Twice'));
  guard('made value, not resolved: the object it returns has a spread', () => unresolvedT('Spread'));
  guard('made value, not resolved: the object is held in a variable before it is returned', () => unresolvedT('Held'));

  // A provider composed of hooks: a hook called with arguments, and its parameters
  const kq = lib.createSourceQuery({ files: COMPOSED_FILES });
  const KS = 'src/screens/Composed.tsx';
  const kReach = (qq, entry) => qq.reach(KS, entry, { within: 'Composed' });
  guard('composed hooks: a member taken from a hook called with arguments (const { go } = useParts({ save })) is the closure the hook makes, and the parameter it calls (save) is what the call passes (→ readSecret); nothing is listed', () => {
    const r = kReach(kq, 'onGo');
    return r.has('readSecret') && r.functions.some((f) => f.startsWith('src/hooks/parts.ts:') && f.endsWith(' go')) && r.notFollowed.length === 0;
  }, () => JSON.stringify(kReach(kq, 'onGo').notFollowed));
  guard('composed hooks: a parameter handed on as a value (setTimeout(save, 0)) is followed to what the call passes', () => kReach(kq, 'onLater').has('readSecret'));
  guard('composed hooks: a state setter handed to a hook (setCount) is described as React\'s setter, which cannot hide a call', () => {
    const e = kReach(kq, 'onBump').notFollowed.find((x) => x.name === 'setCount');
    return Boolean(e) && e.binding.kind === 'variable' && e.binding.from === 'useState' && e.binding.position === 1 && kq.cannotHide(e);
  }, () => JSON.stringify(kReach(kq, 'onBump').notFollowed));
  guard('composed hooks: a parameter given a value the helper cannot see (other = makeOther()) is listed, described as what made it', () => {
    const e = kReach(kq, 'onPoke').notFollowed.find((x) => x.name === 'other');
    return Boolean(e) && e.reason === 'unknown binding' && e.binding.from === 'makeOther';
  }, () => JSON.stringify(kReach(kq, 'onPoke').notFollowed));
  guard('composed hooks, not resolved: a function called with arguments that is not a hook (makeParts, not named use…)', () => {
    const r = kReach(kq, 'onMade');
    const e = r.notFollowed.find((x) => x.name === 'goMade');
    return !r.has('readSecret') && Boolean(e) && e.binding.from === 'makeParts' && e.binding.property === 'go';
  }, () => JSON.stringify(kReach(kq, 'onMade').notFollowed));
  const kUnresolved = (overlay) => {
    const r = kReach(kq.withOverlay(overlay), 'onGo');
    const e = r.notFollowed.find((x) => x.name === 'save');
    return !r.has('readSecret') && Boolean(e) && e.reason === 'unknown binding' && e.binding.kind === 'parameter';
  };
  guard('composed hooks, not resolved: the hook also handed on as a value somewhere (its calls may not be all)', () =>
    kUnresolved({ 'src/screens/Alias.tsx': "import { useParts } from '../hooks/parts';\nexport const alias = useParts;\n" }));
  guard('composed hooks, not resolved: the hook\'s file imported as a namespace', () =>
    kUnresolved({ 'src/screens/Ns.tsx': "import * as parts from '../hooks/parts';\nexport const n = parts;\n" }));
  guard('composed hooks, not resolved: a second call that passes something the helper cannot see', () =>
    kUnresolved({ 'src/screens/Second.tsx': "import { useParts } from '../hooks/parts';\nimport { makeOther } from '../wallet/other';\nexport function Second() {\n  useParts({ save: makeOther(), setCount: () => undefined, other: () => 0 });\n  return null;\n}\n" }));

  // findExported: a function named by the file that exports it
  const x = lib.createSourceQuery({ files: EXP_FILES });
  const AA = 'src/wallet/aa.ts';
  const at = (d) => `${d.rel}:${d.line} ${d.name}`;
  guard('findExported: a function the file itself exports is the one findFunction finds (the same node, via the file alone)', () => {
    const e = x.findExported(AA, 'local');
    return e.node === x.findFunction(AA, 'local').node && e.rel === AA && JSON.stringify(e.via) === JSON.stringify([AA]) && e.exportedAs === 'local';
  });
  guard('findExported: export { name } from a file is followed into that file (submit is aa-submit.ts\'s, via aa.ts then aa-submit.ts)', () => {
    const e = x.findExported(AA, 'submit');
    return at(e) === 'src/wallet/aa-submit.ts:2 submit' && JSON.stringify(e.via) === JSON.stringify([AA, 'src/wallet/aa-submit.ts']);
  }, () => JSON.stringify(x.findExported(AA, 'submit').via));
  guard('findExported: a renamed re-export (export { quote as priceQuote }) is the original function under its own name, exported as the name asked for', () => {
    const e = x.findExported(AA, 'priceQuote');
    return at(e) === 'src/wallet/aa-quote.ts:1 quote' && e.exportedAs === 'priceQuote';
  }, () => at(x.findExported(AA, 'priceQuote')));
  guard('findExported: export * from a file is followed (starred is aa-star.ts\'s)', () => at(x.findExported(AA, 'starred')) === 'src/wallet/aa-star.ts:1 starred');
  guard('findExported: a name imported and then exported (import { moved as movedLocal }; export { movedLocal as moved }), when its own file exports it', () =>
    at(x.findExported(AA, 'moved')) === 'src/wallet/aa-moved.ts:1 moved' && throwsWith(() => x.findExported('src/wallet/reexp-hidden.ts', 'hiddenThere'), /reexp-hidden\.ts exports no function hiddenThere/));
  guard('findExported: a function the file defines but does not export, and one it only imports, are not exports: both throw', () =>
    throwsWith(() => x.findExported(AA, 'hidden'), /src\/wallet\/aa\.ts exports no function hidden/) &&
      throwsWith(() => x.findExported(AA, 'notReexported'), /exports no function notReexported/) && x.findFunction(AA, 'hidden').name === 'hidden');
  guard('findExported: a name two star exports give differently is refused as ambiguous, and so is one a package\'s star export may give', () =>
    throwsWith(() => x.findExported(AA, 'dup'), /export dup of src\/wallet\/aa\.ts is ambiguous: .*aa-star\.ts.* and .*aa-star2\.ts/) &&
      throwsWith(() => x.findExported('src/wallet/pkgstar.ts', 'moved'), /ambiguous: .*the package pkg-star/));
  guard('findExported: two paths to the same function (a diamond of star exports, one through an alias) are one binding, and a local export hides a starred one', () =>
    at(x.findExported('src/wallet/dia.ts', 'starred')) === 'src/wallet/aa-star.ts:1 starred' &&
      at(x.findExported('src/wallet/localwins.ts', 'starred')) === 'src/wallet/localwins.ts:2 starred');
  guard('findExported: through two barrels (barrel.ts, then aa.ts, then aa-submit.ts)', () => {
    const e = x.findExported('src/wallet/barrel.ts', 'submit');
    return at(e) === 'src/wallet/aa-submit.ts:2 submit' && JSON.stringify(e.via) === JSON.stringify(['src/wallet/barrel.ts', AA, 'src/wallet/aa-submit.ts']);
  });
  guard('findExported: a re-export from a package, or from a file that does not exist, throws naming it', () =>
    throwsWith(() => x.findExported(AA, 'pkgThing'), /comes from the package some-package/) &&
      throwsWith(() => x.findExported(AA, 'lostThing'), /comes from src\/wallet\/aa-lost, which names no file/));
  guard('findExported: an export that is not a function (an object, a class, a namespace) throws', () =>
    throwsWith(() => x.findExported(AA, 'vaultObject'), /is not a function/) && throwsWith(() => x.findExported(AA, 'Engine'), /is not a function/) &&
      throwsWith(() => x.findExported(AA, 'quotes'), /is not a function .*namespace src\/wallet\/aa-quote\.ts/));
  guard('findExported: a function defined twice in its file throws, listing both lines', () =>
    throwsWith(() => x.findExported(AA, 'twice'), new RegExp(`defined 2 times in src/wallet/aa\\.ts \\(lines ${lineIn(EXP_AA, 'export function twice')}, ${lineIn(EXP_AA, 'export function twice') + 1}\\)`)));
  guard('findExported: a cycle of star exports ends, and the missing name throws', () => throwsWith(() => x.findExported('src/wallet/cyc-a.ts', 'nothing'), /exports no function nothing/));
  guard('findExported: the default export, also one imported and exported again', () =>
    at(x.findExported('src/wallet/def.ts', 'default')) === 'src/wallet/def.ts:1 main' && at(x.findExported('src/wallet/def2.ts', 'default')) === 'src/wallet/def.ts:1 main');
  guard('findExported: the top-level export is found where findFunction refuses the name for a same-named nested function', () =>
    at(x.findExported(AA, 'shadowed')) === `${AA}:${lineIn(EXP_AA, 'export function shadowed')} shadowed` && throwsWith(() => x.findFunction(AA, 'shadowed'), /defined 2 times/));
  guard('reach { exported }: the entry is found through the re-export and followed (submit reaches signWith); without it the barrel defines no submit and reach throws', () => {
    const r = x.reach(AA, 'submit', { exported: true });
    return r.has('signWith') && r.functions[0] === 'src/wallet/aa-submit.ts:2 submit' && throwsWith(() => x.reach(AA, 'submit'), /function submit not found in src\/wallet\/aa\.ts/);
  });
  guard('reach { exported }: combined with { within } it throws', () => throwsWith(() => x.reach(AA, 'submit', { exported: true, within: 'x' }), /cannot be combined/));
  const signFromAa = { name: 'signWith', from: './keys', call: (n) => `${n}(1)` };
  guard('reachCheckRows { exported }: a rule names partFn by aa.ts, which re-exports it from parts/; all six rows hold', () => {
    const rows = lib.reachCheckRows(x, { label: 'L', rel: AA, entry: 'partFn', exported: true, forbidden: (n) => n === 'signWith', mutant: signFromAa, expected: [], listName: 'x' });
    return rows.length === 6 && rows.every((r) => r[1]) && rows[0][0].includes('partFn (exported by src/wallet/aa.ts)');
  }, () => JSON.stringify(lib.reachCheckRows(x, { label: 'L', rel: AA, entry: 'partFn', exported: true, forbidden: (n) => n === 'signWith', mutant: signFromAa, expected: [], listName: 'x' }).filter((r) => !r[1])));
  guard('movedCallMutants { exported }: the mutants change the defining file in its own folder, and the forbidden import is rewritten for that folder (./keys from aa.ts is ../keys from parts/)', () => {
    const m = lib.movedCallMutants(x, { rel: AA, entry: 'partFn', exported: true, forbidden: signFromAa });
    return Object.keys(m.moved).sort().join() === 'src/wallet/parts/aa-part.ts,src/wallet/parts/moved-call-mutant.ts' &&
      m.moved['src/wallet/parts/moved-call-mutant.ts'].startsWith("import { signWith } from '../keys';") && m.direct['src/wallet/parts/aa-part.ts'].includes("from '../keys'") &&
      !(AA in m.moved);
  }, () => JSON.stringify(lib.movedCallMutants(x, { rel: AA, entry: 'partFn', exported: true, forbidden: signFromAa })));
  guard('boundaryRow { exported }: the boundary of a rule named through the re-export is found', () =>
    lib.boundaryRow(x, { label: 'L', rel: AA, entry: 'submit', exported: true, forbidden: (n) => n === 'signWith', boundary: 'signWith', through: (p) => p.some((s) => s.startsWith('src/wallet/aa-submit.ts:')) })[1]);
  guard('withCallInjected: a definition found by findExported is changed in its own file; given another file it throws', () => {
    const def = x.findExported(AA, 'partFn');
    return x.withCallInjected('src/wallet/parts/aa-part.ts', def, { statement: 'moved();' }).includes('export function partFn() {\nmoved();\n') &&
      throwsWith(() => x.withCallInjected(AA, def, { statement: 'moved();' }), /defined in src\/wallet\/parts\/aa-part\.ts, not in src\/wallet\/aa\.ts/);
  });

  // The string tables, read by structure
  const k = lib.createSourceQuery({ files: CAT_FILES });
  guard('catalogText: the English and the Spanish sentence of a key, read from the tables by structure, escapes decoded', () =>
    k.catalogText('common.cancel') === 'Cancel' && k.catalogText('common.cancel', 'es') === 'Cancelar' && k.catalogText('quote.escaped') === 'It\'s "here"' &&
      k.catalogText('same1', 'es') === 'Igual');
  guard('catalogText: a key the Spanish table lacks shows the English sentence, as the app\'s translateFrom does; catalogEntry says the Spanish is missing', () => {
    const e = k.catalogEntry('only.english');
    return k.catalogText('only.english', 'es') === 'Only in English' && e.es === null && e.en === 'Only in English' && e.lines.en === lineIn(CAT_EN, "'only.english'") && e.lines.es === null;
  });
  guard('catalogText: an empty Spanish entry is shown as it is, not replaced by the English (translateFrom falls back only when there is no entry)', () =>
    k.catalogText('empty.spanish', 'es') === '' && k.catalogEntry('empty.spanish').es === '');
  guard('catalogText: without params the placeholders are as written; with params each is filled, a missing one stays as written, an unknown one is ignored', () =>
    k.catalogText('inbox.link') === 'Inbox ({count} unread)' && k.catalogText('inbox.link', 'es', { count: 3 }) === 'Bandeja (3 sin leer)' &&
      k.catalogText('pair.twice', 'en', { a: 'x', other: 'y' }) === 'x and x again, then {b}' && k.catalogText('inbox.link', 'en', {}) === 'Inbox ({count} unread)');
  guard('catalogText: a key the English table lacks, and an unknown language, throw', () =>
    throwsWith(() => k.catalogText('no.such.key'), /no string-table entry no\.such\.key in src\/i18n\/en\.ts/) && throwsWith(() => k.catalogText('common.cancel', 'fr'), /no string table for the language "fr"/));
  guard('catalogKeys: every key whose sentence is the text (two share "Same"), in Spanish with the English fallback, none for an unknown text', () =>
    JSON.stringify(k.catalogKeys('Same')) === '["same1","same.two"]' && JSON.stringify(k.catalogKeys('Cancelar', 'es')) === '["common.cancel"]' &&
      JSON.stringify(k.catalogKeys('Only in English', 'es')) === '["only.english"]' && k.catalogKeys('Cancelar').length === 0 && k.catalogKeys('Nothing').length === 0);
  guard('catalogMatches: a filled sentence names its key and what each placeholder stood for; a name used twice must stand for the same text', () => {
    const m = k.catalogMatches('Bandeja (3 sin leer)', 'es');
    return JSON.stringify(m) === '[{"key":"inbox.link","params":{"count":"3"}}]' &&
      JSON.stringify(k.catalogMatches('x and x again, then y')) === '[{"key":"pair.twice","params":{"a":"x","b":"y"}}]' &&
      k.catalogMatches('x and z again, then y').length === 0 && JSON.stringify(k.catalogMatches('Cancel')) === '[{"key":"common.cancel","params":{}}]';
  }, () => JSON.stringify([k.catalogMatches('Bandeja (3 sin leer)', 'es'), k.catalogMatches('x and z again, then y')]));
  const catVariant = (from, to) => k.withOverlay({ 'src/i18n/en.ts': CAT_EN.replace(from, to) });
  guard('catalogText: an entry that is not a string literal, a spread, or a key written twice makes the table unreadable (it throws, never answers from part of it)', () =>
    throwsWith(() => catVariant("'only.english': 'Only in English',", "'only.english': ONLY,").catalogText('common.cancel'), /only\.english at src\/i18n\/en\.ts:\d+ is not a string literal/) &&
      throwsWith(() => catVariant("  same1: 'Same',", '  ...more,\n  same1: \'Same\',').catalogText('common.cancel'), /is not a plain property/) &&
      throwsWith(() => catVariant("  same1: 'Same',", "  same1: 'Same',\n  'same1': 'Again',").catalogText('common.cancel'), /same1 is written twice/));

  // Style literals
  const s = lib.createSourceQuery({ files: STY_FILES });
  const SR = 'src/screens/Styled.tsx';
  const L = (needle) => lineIn(STYLED, needle);
  const rowText = (r) => `${r.line} ${r.property} ${r.shown} ${r.context} ${r.form}`;
  const styleRows = (opts) => s.styleLiterals('src', opts).filter((r) => r.rel === SR).map(rowText).sort();
  const wantStyle = [
    `${L('<View style')} gap 8 style prop literal`, `${L('<View style')} padding 12 style prop conditional`, `${L('<View style')} padding 16 style prop conditional`,
    `${L('fontSize: 13')} fontSize 13 style prop literal`, `${L('<ScrollView')} paddingBottom 24 style prop literal`,
    `${L('const header')} marginTop -4 other literal`, `${L('const header')} fontWeight "600" other literal`,
    `${L('box:')} borderRadius 10 StyleSheet.create literal`, `${L('box:')} paddingHorizontal 12 StyleSheet.create literal`,
    `${L('title:')} fontSize 18 StyleSheet.create literal`, `${L('title:')} fontWeight "bold" StyleSheet.create literal`, `${L('title:')} margin 0 StyleSheet.create literal`,
    `${L('title:')} marginTop 2 StyleSheet.create literal`, `${L('export const Created')} fontSize 11 style prop literal`,
  ].sort();
  guard('styleLiterals: every literal of the named properties, in StyleSheet.create, inline style={{…}} (also in an array), contentContainerStyle, createElement\'s props and a plain object, each with its context', () =>
    JSON.stringify(styleRows({ exclude: ['src/ui', 'src/theme-tokens.ts'] })) === JSON.stringify(wantStyle),
  () => JSON.stringify(styleRows({ exclude: ['src/ui', 'src/theme-tokens.ts'] })));
  guard('styleLiterals: a name, a member or a computation is not a literal; a property outside the set (borderWidth), a type and a comment are not read', () => {
    const rows = s.styleLiterals(SR);
    return !rows.some((r) => r.property === 'lineHeight' || r.property === 'borderWidth' || r.value === 99 || r.value === 77) && !rows.some((r) => r.property === 'margin' && r.line === L('margin: theme.lh'));
  });
  guard('styleLiterals: both branches of a conditional are listed; a negative number and a string ("600" as const) keep their values; a quoted key counts; the StyleSheet entry is named', () => {
    const rows = s.styleLiterals(SR);
    const pad = rows.filter((r) => r.property === 'padding').map((r) => r.value);
    return JSON.stringify(pad) === '[12,16]' && rows.some((r) => r.value === -4) && rows.some((r) => r.value === '600' && r.shown === '"600"') &&
      rows.some((r) => r.property === 'marginTop' && r.value === 2 && r.style === 'title') && rows.find((r) => r.property === 'borderRadius').style === 'box';
  });
  guard('styleLiterals: { exclude } leaves out a folder and a file; without it both are scanned', () =>
    s.styleLiterals('src', { exclude: ['src/ui', 'src/theme-tokens.ts'] }).length === 14 && s.styleLiterals('src').length === 16 &&
      s.styleLiterals('src', { exclude: ['src/ui/'] }).length === 15 && s.styleLiterals(['src', 'src/theme-tokens.ts'], { exclude: ['src/ui'] }).length === 15,
  () => JSON.stringify([s.styleLiterals('src', { exclude: ['src/ui', 'src/theme-tokens.ts'] }).length, s.styleLiterals('src').length]));
  guard('styleLiterals: { properties } narrows the scan (fontSize only)', () =>
    JSON.stringify(s.styleLiterals(SR, { properties: /^fontSize$/ }).map((r) => r.value)) === '[13,18,11]', () => JSON.stringify(s.styleLiterals(SR, { properties: /^fontSize$/ })));
  const colourRows = (opts) => s.colourLiterals('src', opts).map((r) => `${r.rel}:${r.line} ${r.property} ${r.shown} ${r.why} ${r.context}`);
  guard('colourLiterals: a colour written as text anywhere, and any string a colour property or attribute takes (white, transparent through a conditional); not a type, a comment or a text that only contains a #', () =>
    JSON.stringify(colourRows({ exclude: ['src/ui'] })) === JSON.stringify([
      `${SR}:${L('<Text style={{ fontSize')} color "#ff0000" colour property style prop`,
      `${SR}:${L('<ActivityIndicator')} color "white" colour property jsx attribute`,
      `${SR}:${L("'transparent'")} color "transparent" colour property style prop`,
      `${SR}:${L('box:')} backgroundColor "rgba(0, 0, 0, 0.5)" colour property StyleSheet.create`,
      `${SR}:${L('const brand')} null "#f7931a" colour text other`,
      `${SR}:${L('const brand')} null "hsl(30, 50%, 50%)" colour text other`,
    ]) && s.colourLiterals('src').length === 7,
  () => JSON.stringify(colourRows({ exclude: ['src/ui'] })));
  guard('literalSummary: totals by property and by context; values most frequent first, 600 and "600" told apart', () => {
    const sum = lib.literalSummary(s.styleLiterals('src'));
    const fs = sum.byProperty.fontSize;
    const fw = lib.literalSummary([{ property: 'fontWeight', shown: '600', context: 'c' }, { property: 'fontWeight', shown: '"600"', context: 'c' }, { property: 'fontWeight', shown: '"600"', context: 'c' }]);
    return sum.total === 16 && fs.total === 5 && JSON.stringify(fs.values) === '[["15",2],["11",1],["13",1],["18",1]]' && sum.byContext['StyleSheet.create'] === 7 &&
      sum.byContext['style prop'] === 6 && sum.byContext.other === 3 && JSON.stringify(fw.byProperty.fontWeight.values) === '[["\\"600\\"",2],["600",1]]';
  }, () => JSON.stringify(lib.literalSummary(s.styleLiterals('src'))));
  guard('countBaselineRows: an equal count holds; a rise fails saying a literal was added; a fall fails asking for the baseline to be lowered; a key missing from either side counts as 0', () => {
    const rows = lib.countBaselineRows({ label: 'B', counts: { a: 3, b: 1, c: 2, e: 1 }, baseline: { a: 3, b: 2, c: 1, d: 0 }, lower: 'the command' });
    const by = Object.fromEntries(rows.map((r) => [r[0].split(': ')[1].split(' ')[0], r]));
    return rows.length === 5 && by.a[1] && by.d[1] && !by.b[1] && /fell from 2 to 1: lower the baseline to 1 \(the command\)/.test(by.b[2]) &&
      !by.c[1] && /rose from 1 to 2: a literal was added/.test(by.c[2]) && !by.e[1] && /rose from 0 to 1/.test(by.e[2]);
  }, () => JSON.stringify(lib.countBaselineRows({ label: 'B', counts: { a: 3, b: 1, c: 2, e: 1 }, baseline: { a: 3, b: 2, c: 1, d: 0 }, lower: 'the command' })));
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
// The new queries on the app's own tree
// ---------------------------------------------------------------------------

console.log('');
console.log('check-source-query: findExported, the string tables and the style scans on the app\'s own tree');
const app = real.appSource;
/** Runs a check whose body may throw; a throw fails it with the message. */
const realCheck = (name, fn, detail = () => '') => {
  let ok = false;
  let why = '';
  try {
    ok = Boolean(fn());
    if (!ok) why = String(detail());
  } catch (e) {
    why = `threw: ${e && e.message}`;
  }
  check(name, ok, why);
};

// findExported: recovery.ts re-exports three functions from recovery-text.ts, the form the split of aa.ts will take.
realCheck('findExported (app): formatDuration, which src/wallet/recovery.ts re-exports, is found in recovery-text.ts, via both files; findFunction on recovery.ts finds nothing', () => {
  const e = app.findExported('src/wallet/recovery.ts', 'formatDuration');
  let plain = null;
  try {
    plain = app.findFunction('src/wallet/recovery.ts', 'formatDuration');
  } catch {
    plain = null;
  }
  return e.rel === 'src/wallet/recovery-text.ts' && e.name === 'formatDuration' && JSON.stringify(e.via) === '["src/wallet/recovery.ts","src/wallet/recovery-text.ts"]' && plain === null;
});
realCheck('reach { exported } (app): from recovery.ts\'s re-export, formatDuration reaches what it reaches from its own file', () => {
  const a = app.reach('src/wallet/recovery.ts', 'formatDuration', { exported: true });
  const b = app.reach('src/wallet/recovery-text.ts', 'formatDuration');
  return JSON.stringify(a.names) === JSON.stringify(b.names) && JSON.stringify(a.functions) === JSON.stringify(b.functions);
});
{
  // Every function aa.ts defines and exports itself: findExported must answer exactly as findFunction does, so a pin
  // can move to findExported before the split. As functions move out behind re-exports the list shrinks; the
  // in-memory checks above say what findExported does for a re-exported one.
  const AA_REL = 'src/wallet/aa.ts';
  const names = [];
  for (const st of app.parse(AA_REL).statements) {
    const exported = st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    if (ts.isFunctionDeclaration(st) && st.name && st.body) names.push(st.name.text);
    else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        const init = d.initializer;
        if (ts.isIdentifier(d.name) && init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) names.push(d.name.text);
      }
    }
  }
  const differ = [];
  for (const n of names) {
    let same = false;
    try {
      same = app.findExported(AA_REL, n).node === app.findFunction(AA_REL, n).node;
    } catch (e) {
      differ.push(`${n}: ${e && e.message}`);
      continue;
    }
    if (!same) differ.push(n);
  }
  check(`findExported (app): for each of the ${names.length} functions src/wallet/aa.ts exports itself, findExported gives the function findFunction gives`,
    differ.length === 0, JSON.stringify(differ));
  // Every function aa.ts re-exports by name from a file of its own folder (`export { a, b } from './x.ts'`):
  // findExported must give the function findFunction finds in that file.
  const reexported = [];
  const differRe = [];
  for (const st of app.parse(AA_REL).statements) {
    if (!ts.isExportDeclaration(st) || st.isTypeOnly || !st.exportClause || !ts.isNamedExports(st.exportClause)) continue;
    const spec = st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
    if (spec === null || !spec.startsWith('./')) continue;
    const home = `src/wallet/${spec.slice(2)}`;
    for (const el of st.exportClause.elements) {
      if (el.isTypeOnly || el.propertyName) continue;
      const n = el.name.text;
      let defined = null;
      try {
        defined = app.findFunction(home, n);
      } catch (e) {
        // Not a function (a constant, a class): findExported is not asked for it. Any other answer is a difference.
        if (!/not found in/.test(String(e && e.message))) differRe.push(`${n}: ${e && e.message}`);
        continue;
      }
      reexported.push(n);
      let same = false;
      try {
        same = app.findExported(AA_REL, n).node === defined.node;
      } catch (e) {
        differRe.push(`${n}: ${e && e.message}`);
        continue;
      }
      if (!same) differRe.push(n);
    }
  }
  check(`findExported (app): for each of the ${reexported.length} functions src/wallet/aa.ts re-exports from the files split out of it, findExported gives the function findFunction gives in that file`,
    reexported.length > 0 && differRe.length === 0, JSON.stringify(differRe));
}

// Values taken from a hook, on the app's own tree: useI18n makes its value, the WalletConnect context is a provider's
// value, and src/config/networks.ts makes its endpoint resolver at the top of the file. Each is followed with calls
// only, so that the member is shown resolved and not only reached through the body of the function that made it.
{
  const probe = (body, from, hook) => app.withOverlay({
    'src/screens/ReachProbe.tsx': `import { ${hook} } from '${from}';\nexport function Probe() {\n${body}\n}\n`,
  }).reach('src/screens/ReachProbe.tsx', 'Probe', { followReferences: false });
  realCheck('made value (app): a member taken from useI18n (const { localize } = useI18n(); localize()) is src/i18n/index.ts\'s localize, and it is not listed as a place not followed', () => {
    const r = probe("  const { localize } = useI18n();\n  return localize('Cancel');", '../i18n/useI18n', 'useI18n');
    return r.functions.some((f) => /^src\/i18n\/index\.ts:\d+ localize$/.test(f)) && !r.notFollowed.some((e) => e.name === 'localize');
  });
  realCheck('context (app): a member taken from useWalletConnect (const { pair } = useWalletConnect(); pair()) is the provider\'s pair in src/wallet/WalletConnectContext.tsx, and it is not listed as a place not followed', () => {
    const r = probe("  const { pair } = useWalletConnect();\n  return pair('wc:probe');", '../wallet/WalletConnectContext', 'useWalletConnect');
    return r.functions.some((f) => /^src\/wallet\/WalletConnectContext\.tsx:\d+ pair$/.test(f)) && !r.notFollowed.some((e) => e.name === 'pair');
  });
  realCheck('made value (app): the endpoint resolver src/config/networks.ts makes at the top of the file is followed into its closures (reportEndpointFailure → defaultResolver.reportFailure → createDefaultEndpointResolver.reportFailure)', () => {
    const r = app.reach('src/config/networks.ts', 'reportEndpointFailure');
    return r.functions.some((f) => /^src\/config\/endpoint-probe\.ts:\d+ createDefaultEndpointResolver\.reportFailure$/.test(f)) &&
      !r.notFollowed.some((e) => e.name === 'defaultResolver.reportFailure');
  }, () => JSON.stringify(app.reach('src/config/networks.ts', 'reportEndpointFailure').notFollowed.map((e) => e.at)));
}

// The string tables: catalogText must answer as the app's own lookup does.
{
  const keys = app.catalogAllKeys();
  const enKeys = Object.keys(EN_TABLE);
  check(`catalogText (app): the English table read by structure has the same ${keys.length} keys, in the same order, as the module the app loads`,
    JSON.stringify(keys) === JSON.stringify(enKeys) && keys.length > 3000, `${keys.length} read, ${enKeys.length} loaded`);
  const mismatch = [];
  for (const key of keys) {
    for (const lang of ['en', 'es']) {
      if (app.catalogText(key, lang) !== I18N.translateIn(lang, key)) mismatch.push(`${lang} ${key}`);
      const names = I18N.placeholdersOf(EN_TABLE[key]);
      if (names.length > 0) {
        // Every placeholder filled but the last, which stays as written: fill()'s rule for a missing parameter, too.
        const params = Object.fromEntries(names.slice(0, -1).map((n, i) => [n, `<${n}-${i}>`]));
        if (app.catalogText(key, lang, params) !== I18N.translateIn(lang, key, params)) mismatch.push(`${lang} ${key} with params`);
      }
    }
  }
  check(`catalogText (app): for all ${keys.length} keys, in English and in Spanish, with and without params, the sentence is the one the app's translateIn gives (src/i18n/index.ts loaded under Node)`,
    mismatch.length === 0, mismatch.slice(0, 10).join('; '));
  const missingEs = keys.filter((key) => app.catalogEntry(key).es === null);
  check(`catalogEntry (app): ${missingEs.length} keys have no Spanish entry, the same keys es.ts lacks as loaded`,
    JSON.stringify(missingEs) === JSON.stringify(enKeys.filter((key) => !Object.hasOwn(ES_TABLE, key))), JSON.stringify(missingEs.slice(0, 10)));
  // With an entry taken out of es.ts (an overlay), both readings fall back to the English in the same way.
  const KEY = 'common.cancel';
  const esText = app.text('src/i18n/es.ts');
  const line = esText.split('\n').find((l) => l.startsWith(`  '${KEY}':`));
  const without = app.withOverlay({ 'src/i18n/es.ts': esText.replace(`${line}\n`, '') });
  const esWithout = { ...ES_TABLE };
  delete esWithout[KEY];
  realCheck(`catalogText (app): with ${KEY} taken out of es.ts, its Spanish is the English, as translateFrom gives it with that table`, () =>
    typeof line === 'string' && without.catalogEntry(KEY).es === null && without.catalogText(KEY, 'es') === EN_TABLE[KEY] &&
      without.catalogText(KEY, 'es') === I18N.translateFrom({ en: EN_TABLE, es: esWithout }, 'es', KEY) && app.catalogText(KEY, 'es') !== EN_TABLE[KEY]);
  const wrong = keys.filter((key) => I18N.placeholdersOf(EN_TABLE[key]).length === 0).filter((key) => {
    const found = app.catalogKeys(EN_TABLE[key]);
    return found.length !== 1 || found[0] !== key || I18N.idOfEnglish(EN_TABLE[key]) !== key;
  });
  check('catalogKeys (app): every English entry without a placeholder names exactly its own key, as the app\'s idOfEnglish does', wrong.length === 0, wrong.slice(0, 10).join(', '));
  realCheck('catalogMatches (app): a filled sentence ("Inbox (3 unread)") names inbox.link with count 3', () =>
    app.catalogMatches('Inbox (3 unread)').some((m) => m.key === 'inbox.link' && m.params.count === '3'));
}

// The style scans: the baseline of the literals the token slices will replace, which may only go down.
{
  const counts = styleCounts(app);
  for (const row of real.countBaselineRows({ label: 'style literals outside src/ui and src/theme-tokens.ts', counts: counts.sizes, baseline: STYLE_BASELINE.sizes, lower: LOWER_COMMAND })) check(...row);
  for (const row of real.countBaselineRows({ label: 'colour literals outside src/theme-palette.ts', counts: counts.colours, baseline: STYLE_BASELINE.colours, lower: LOWER_COMMAND })) check(...row);
  // A plain text search for `property: literal` must find nothing the structural scan misses.
  const rows = app.styleLiterals(STYLE_SCOPE.paths, { exclude: STYLE_SCOPE.exclude });
  const found = new Set(rows.map((r) => `${r.rel}:${r.line}:${r.property}`));
  const missed = [];
  const TEXT_LITERAL = /\b([A-Za-z]+)\s*:\s*(-?\d+(?:\.\d+)?|'[^']*'|"[^"]*")/g;
  for (const rel of scopeFiles(app, STYLE_SCOPE)) {
    app.text(rel).split('\n').forEach((text, i) => {
      if (/^\s*(\/\/|\*)/.test(text)) return;
      for (const m of text.matchAll(TEXT_LITERAL)) if (real.STYLE_LITERAL_PROPERTIES.test(m[1]) && !found.has(`${rel}:${i + 1}:${m[1]}`)) missed.push(`${rel}:${i + 1} ${m[0]}`);
    });
  }
  check(`styleLiterals (app): a plain text search for "property: literal" outside comments finds none of the ${rows.length} that the scan misses`, missed.length === 0, missed.slice(0, 10).join('; '));
  // A colour written as a quoted string that is not a row must sit inside a longer string (an SVG in the in-app browser's script).
  const colourRows = app.colourLiterals(COLOUR_SCOPE.paths, { exclude: COLOUR_SCOPE.exclude });
  const colourAt = new Set(colourRows.map((r) => `${r.rel}:${r.line}`));
  const COLOUR_QUOTED = /(['"`])(#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgba?|hsla?)\([^)'"`]*\))\1/g;
  const inside = [];
  const unexplained = [];
  for (const rel of scopeFiles(app, COLOUR_SCOPE)) {
    const strings = app.namesIn(rel).strings;
    app.text(rel).split('\n').forEach((text, i) => {
      if (/^\s*(\/\/|\*)/.test(text)) return;
      for (const m of text.matchAll(COLOUR_QUOTED)) {
        if (colourAt.has(`${rel}:${i + 1}`)) continue;
        if (strings.some((st) => st.line === i + 1 && st.text !== m[2] && st.text.includes(m[2]))) inside.push(`${rel}:${i + 1}`);
        else unexplained.push(`${rel}:${i + 1} ${m[0]}`);
      }
    });
  }
  check(`colourLiterals (app): every colour a text search finds in quotes is one of the ${colourRows.length} rows, or sits inside a longer string (${inside.length} today: ${[...new Set(inside)].join(', ')})`,
    unexplained.length === 0, unexplained.slice(0, 10).join('; '));
  // The baseline check catches a literal added in a new screen, and does not count one added under src/ui.
  const added = (rel) => styleCounts(app.withOverlay({ [rel]: "import { Text } from 'react-native';\nexport const M = () => <Text style={{ fontSize: 13, color: '#123456' }}>m</Text>;\n" }));
  realCheck('style literals (app, mutant): a new screen with an inline fontSize and colour raises both counts above the baseline, so its rows fail; the same file under src/ui changes no size count', () => {
    const inScreens = added('src/screens/StyleMutantScreen.tsx');
    const inUi = added('src/ui/StyleMutant.tsx');
    const rowsFail = (c) => real.countBaselineRows({ label: 'm', counts: c.sizes, baseline: STYLE_BASELINE.sizes, lower: '' }).some((r) => !r[1]) &&
      real.countBaselineRows({ label: 'm', counts: c.colours, baseline: STYLE_BASELINE.colours, lower: '' }).some((r) => !r[1]);
    return inScreens.sizes.fontSize === counts.sizes.fontSize + 1 && inScreens.colours.color === (counts.colours.color ?? 0) + 1 && rowsFail(inScreens) &&
      JSON.stringify(inUi.sizes) === JSON.stringify(counts.sizes);
  });
}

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
  // An element wrapped by a component of its own file
  ['{ throughLocal } is ignored', 'parentElement { throughLocal }: an element inside a local wrapper',
    'if (throughLocal) return parentThroughLocal(record.rel, record.element, record.usedAt ?? [], 0);', ''],
  ['the walk does not go on from where the wrapper is used', 'parentElement { throughLocal }: an element inside a local wrapper',
    'if (usedAt.length > 0) return parentThroughLocal(rel, usedAt[0].element, usedAt.slice(1), depth);', ''],
  ['a wrapper that places its children at its top is taken for their parent', 'parentElement { throughLocal }: through props.children',
    'if (w.holder === null) return parentThroughLocal(rel, p, usedAt, depth + 1);', 'if (w.holder === null) return parent;'],
  ['props.children is not seen as the children', 'localWrapper: a component of the file that places {children} once',
    "else if (p.name.text === 'children') (placedAsChild(p) ? placements : others).push(p);", ''],
  ['a wrapper that cannot be seen through is seen through anyway', 'parentElement { throughLocal }: a wrapper it cannot see through',
    'if (w.why !== null) return { ...parent, opaque:', 'if (false) return { ...parent, opaque:'],
  ['an element given in an attribute is taken for a child', 'parentElement { throughLocal }: a wrapper it cannot see through',
    'if (node.pos < p.openingElement.end) return', 'if (false) return'],
  ['children placed twice are taken as placed once', 'localWrapper: a component that places its children twice',
    'if (placements.length !== 1) return answer(', 'if (placements.length < 1) return answer('],
  ['children used in another way are not told apart', 'localWrapper: a component that places its children twice',
    'if (others.length > 0) return answer(`uses its children other than as {children}', 'if (false) return answer(`uses its children other than as {children}'],
  ['props handed on whole are not told apart', 'localWrapper: a component that places its children twice',
    "if (others.some((n) => ts.isIdentifier(n) && n.text === props)) return answer('hands its props on whole');", ''],
  ['a component that wraps itself is followed without end', 'parentElement { throughLocal }: an imported component is an element as before',
    'if (depth >= WRAPPER_DEPTH) return', 'if (false) return'],
  ['the uses of nested wrappers kept in the wrong order', 'parentElement { throughLocal }: leaving a wrapper used inside another wrapper',
    '[parent, ...usedAt], depth + 1)', '[...usedAt, parent], depth + 1)'],
  ['a rest element named children taken for the children', 'localWrapper: a component whose children are a rest element',
    'param.name.elements.find((e) => !e.dotDotDotToken && propertyNameText', 'param.name.elements.find((e) => propertyNameText'],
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
    "if (found.kind === 'parameter') {", 'if (false) {'],
  ['the property a destructured name was taken from is lost', 'notFollowed: a hook result renamed',
    'if (el) return { property: propertyNameText(el.propertyName ?? el.name) };', 'if (el) return {};'],
  ['a method of an unknown object is not listed', 'notFollowed: a method of a parameter',
    "skip(def, c.node, c.name, 'member of an unknown object', { binding });", 'void binding;'],
  ['a computed callee is not listed', 'notFollowed: a computed callee', "skip(def, n, `(${normalized(callee).slice(0, 60)})()`, 'computed callee');", 'void 0;'],
  ['an inline function called at once is listed as computed', 'notFollowed: a function written inline',
    '!ts.isArrowFunction(callee) && !ts.isFunctionExpression(callee)) {', 'true) {'],
  ['an object literal handed on as a value is not followed', 'reach: an object literal handed on', "if (b.kind === 'object') followMembers(def, b, step);", ''],
  ['a name in stopAt is not listed', 'notFollowed: a name in stopAt', "if (names.some((n) => stop.has(n))) skip(def, c.node, c.name, 'stopped by stopAt');",
    'if (names.some((n) => stop.has(n))) void 0;'],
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
  ['movedCallMutants\' renamed mutant keeps the name', 'movedCallMutants: the new file sits next to the entry', "renamed: { [home]: inject('movedCall();', useHelper), [helperRel]: helper('renamedForMutant') },",
    "renamed: { [home]: inject('movedCall();', useHelper), [helperRel]: helper(plainName) },"],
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
  // importRuleRows
  ['importRuleRows leaves out names marked type', 'importRuleRows: a type-only name',
    'if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) names.push(', 'if (nb && ts.isNamedImports(nb)) for (const el of nb.elements.filter((x) => !x.isTypeOnly && !c.isTypeOnly)) names.push('],
  ['importRuleRows misses re-exports', 'importRuleRows: a type-only name',
    '} else if (ts.isExportDeclaration(st) && st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier)) {\n      const all = st.isTypeOnly',
    '} else if (false) {\n      const all = st.isTypeOnly'],
  ['importRuleRows misses dynamic loads', 'importRuleRows: a type-only name', "for (const d of q.dynamicLoads(rel)) if (d.spec !== '?') add(d.spec, d.line, [d.how]);", ''],
  ['importRuleRows misses a file under a folder', 'importRuleRows: the names taken', ' || from.folders.some((d) => target.startsWith(`${d}/`));', ';'],
  ['importRuleRows keeps exceptions no longer taken', 'importRuleRows: an unlisted name', 'a name no longer taken is struck from the list)`, stale.length === 0,', 'a name no longer taken is struck from the list)`, true,'],
  ['importRuleRows does not look for loads by a computed name', 'importRuleRows: an unlisted name', 'loads a module by a computed name`, computed.length === 0,', 'loads a module by a computed name`, true,'],
  ['importRuleRows\' mutants never change the tree', 'importRuleRows: the names taken', 'caught = unlisted(found(q.withOverlay(overlay))).length > 0;', 'caught = unlisted(found(q)).length > 0;'],
  // forbiddenFile, several mutant calls, stopAt, boundaryRow
  ['reachAudit ignores forbiddenFile', 'reachAudit: forbiddenFile', 'if (!forbiddenFile(rel)) continue;', 'continue;'],
  ['reachCheckRows uses only the first of several mutant calls', 'reachCheckRows: a list of mutant calls', 'const specs = Array.isArray(mutant) ? mutant : [mutant];',
    'const specs = [Array.isArray(mutant) ? mutant[0] : mutant];'],
  ['reachCheckRows does not use forbiddenFile for its mutants', 'reachCheckRows: forbiddenFile is used for the mutants',
    'caught = reachAudit(run(q.withOverlay(overlay)), { forbidden, forbiddenFile }).hits.length > 0;', 'caught = reachAudit(run(q.withOverlay(overlay)), { forbidden }).hits.length > 0;'],
  ['reachCheckRows ignores stopAt', 'reachCheckRows: { stopAt } is a boundary', 'qq.reach(rel, entry, { within, stopAt, exported })', 'qq.reach(rel, entry, { within, exported })'],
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
  // Values made by the function that hands them out
  ['a value a hook makes is not resolved', 'made value: a member destructured from a hook', 'if (literals.length > 0) {', 'if (false) {'],
  ['a value a factory makes is not resolved', 'made value: a factory called with no arguments', 'if (literals.length > 0) {', 'if (false) {'],
  ['a member written in the made value is named by another function', 'made value: a member called on the whole value',
    'return { ok: true, rel, object: literals[0], fallback: null, context: hookDef.name, made: true };', "return { ok: true, rel, object: literals[0], fallback: null, context: 'value', made: true };"],
  ['a function with more than one return is resolved by its first', 'made value, not resolved: a function with more than one return',
    "if (returns.length !== 1) return fail('the function has more than one return and returns an object literal');", ''],
  ['a made value with a spread is resolved', 'made value, not resolved: the object it returns has a spread',
    "if (literals[0].properties.some((p) => ts.isSpreadAssignment(p))) return fail('the object the function returns has a spread');", ''],
  // A provider composed of hooks
  ['a member taken from a hook called with arguments is not resolved', 'composed hooks: a member taken from a hook called with arguments',
    'if (init.arguments.length > 0 && (v.made !== true || !HOOK_NAME.test(hook.name))) return null;', 'if (init.arguments.length > 0) return null;'],
  ['a function called with arguments is taken for a hook whatever its name', 'composed hooks, not resolved: a function called with arguments that is not a hook',
    'const HOOK_NAME = /^use[A-Z0-9]/;', 'const HOOK_NAME = /^/;'],
  ['a hook\'s parameter is not followed to what its calls pass', 'composed hooks: a member taken from a hook called with arguments',
    'const given = forwardedFunctions(def.rel, c.name, c.node);', 'const given = null;'],
  ['a hook\'s parameter handed on as a value is not followed', 'composed hooks: a parameter handed on as a value',
    'const given = forwardedFunctions(def.rel, ref.name, ref.node);', 'const given = null;'],
  ['a state setter handed to a hook is described as a parameter', 'composed hooks: a state setter handed to a hook',
    'if (fwd !== null) return bindingOf(fwd.rel, fwd.name, fwd.site);', ''],
  ['a hook handed on as a value still has its parameters followed', 'composed hooks, not resolved: the hook also handed on as a value',
    'if (p && ts.isCallExpression(p) && p.expression === n) sites.push({ rel: f, call: p });\n          else bad = true;', 'if (p && ts.isCallExpression(p) && p.expression === n) sites.push({ rel: f, call: p });'],
  ['a namespace import of the hook\'s file is ignored', 'composed hooks, not resolved: the hook\'s file imported as a namespace',
    'ts.isNamespaceImport(st.importClause.namedBindings) && ts.isStringLiteralLike(st.moduleSpecifier)', 'false'],
  ['a parameter is resolved when one call passes something unseen', 'composed hooks, not resolved: a second call',
    '      if (fns === null) return null;\n      defs.push(...fns);', '      if (fns === null) continue;\n      defs.push(...fns);'],
  // findExported, and the entries named through it
  ['findExported does not follow star exports', 'findExported: export * from a file is followed',
    'return stars.flatMap((from) => exportImport(rel, from, wanted, via, seen));', 'return [];'],
  ['a renamed re-export is looked up under its new name', 'findExported: a renamed re-export',
    'if (from !== null) return exportImport(rel, from, local, via, seen);', 'if (from !== null) return exportImport(rel, from, wanted, via, seen);'],
  ['a function the file defines but does not export counts as exported', 'findExported: a function the file defines but does not export',
    'if (exportsLocally(rel, wanted)) return', 'if (true) return'],
  ['an imported name exported again is resolved without asking whether its own file exports it', 'findExported: a name imported and then exported',
    'return viaImport(local) ?? [{ binding: resolveName(rel, local, null), via }];', 'return [{ binding: resolveName(rel, local, null), via }];'],
  ['an ambiguous star export is not refused', 'findExported: a name two star exports give differently', 'if (distinct.length > 1) {', 'if (distinct.length > 99) {'],
  ['two paths to the same function count as two bindings', 'findExported: two paths to the same function',
    'if (node !== null && distinct.some(', 'if (false && distinct.some('],
  ['a re-export from a package is not named as such', 'findExported: a re-export from a package', "if (binding.kind === 'package') throw", "if (false) throw"],
  ['an export defined twice in its file is not refused', 'findExported: a function defined twice', 'if (binding.defs.length > 1) {', 'if (binding.defs.length > 99) {'],
  ['reach ignores { exported }', 'reach { exported }: the entry is found', 'if (!exported) return findFunction(rel, name, { within });', 'return findFunction(rel, name, { within });'],
  ['movedCallMutants does not rewrite the forbidden import for the defining file\'s folder', 'movedCallMutants { exported }', 'from = posix.relative(dir, target);', 'from = forbidden.from;'],
  ['movedCallMutants changes the exporting file instead of the defining one', 'movedCallMutants { exported }',
    'const home = def !== null ? def.rel : normalizeRel(rel);', 'const home = normalizeRel(rel);'],
  ['reachCheckRows builds its mutants without { exported }', 'reachCheckRows { exported }',
    'movedCallMutants(q, { rel, entry, within, exported, forbidden: spec })', 'movedCallMutants(q, { rel, entry, within, forbidden: spec })'],
  ['reachCheckRows reaches from the entry without { exported }', 'reachCheckRows { exported }',
    ': qq.reach(rel, entry, { within, stopAt, exported }));', ': qq.reach(rel, entry, { within, stopAt }));'],
  ['boundaryRow ignores { exported }', 'boundaryRow { exported }', 'q.reach(rel, entry, { within, exported });', 'q.reach(rel, entry, { within });'],
  ['withCallInjected changes a file that does not define the function it is given', 'withCallInjected: a definition found by findExported',
    "if (typeof name !== 'string' && name.rel !== r) throw", 'if (false) throw'],
  // The string tables
  ['a key the Spanish table lacks shows nothing', 'catalogText: a key the Spanish table lacks', "const template = typeof own === 'string' ? own : entry.en;", 'const template = own;'],
  ['an empty Spanish entry is replaced by the English', 'catalogText: an empty Spanish entry', "const template = typeof own === 'string' ? own : entry.en;", 'const template = own ? own : entry.en;'],
  ['a placeholder with no parameter is filled with "undefined"', 'catalogText: without params the placeholders',
    '(Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole)', 'String(params[name])'],
  ['a placeholder used twice may stand for two texts', 'catalogMatches: a filled sentence', 'const i = names.indexOf(m[1]);', 'const i = -1;'],
  ['an entry that is not a string literal is read anyway', 'catalogText: an entry that is not a string literal',
    'if (!value || !ts.isStringLiteralLike(value)) throw', 'if (!value) throw'],
  ['a key written twice is read anyway', 'catalogText: an entry that is not a string literal', 'if (table.has(p.name.text)) throw', 'if (false) throw'],
  ['catalogKeys compares the English whatever the language', 'catalogKeys:', 'catalogKeysAll().filter((k) => catalogText(k, lang) === text)', 'catalogKeysAll().filter((k) => catalogText(k) === text)'],
  ['an entry\'s escapes are not decoded', 'catalogText: the English and the Spanish sentence',
    'table.set(p.name.text, { text: value.text, line: lineOf(p) });', 'table.set(p.name.text, { text: value.getText().slice(1, -1), line: lineOf(p) });'],
  // Style and colour literals
  ['the branches of a conditional are not read', 'styleLiterals: both branches of a conditional', 'if (ts.isConditionalExpression(e)) return [', 'if (false) return ['],
  ['a negative number is not a literal', 'styleLiterals: both branches of a conditional',
    'if (ts.isPrefixUnaryExpression(e) && ts.isNumericLiteral(e.operand) &&', 'if (false &&'],
  ['{ exclude } is ignored', 'styleLiterals: { exclude }', 'for (const f of files) if (!excluded(f, exclude)) list.add(f);', 'for (const f of files) list.add(f);'],
  ['{ exclude } leaves out a file but not a folder', 'styleLiterals: { exclude }', 'return rel === e || rel.startsWith(`${e}/`);', 'return rel === e;'],
  ['contentContainerStyle is not a style prop', 'styleLiterals: every literal of the named properties',
    'const STYLE_PROP = /^(style|[A-Za-z_$][A-Za-z0-9_$]*Style)$/;', 'const STYLE_PROP = /^style$/;'],
  ['StyleSheet.create is not recognised', 'styleLiterals: every literal of the named properties', '/(^|\\.)StyleSheet\\.create$/.test(', '/^never$/.test('],
  ['createElement\'s style property is not a style prop', 'styleLiterals: every literal of the named properties',
    'if (nearest === null && ts.isPropertyAssignment(p) && p.initializer', 'if (false && ts.isPropertyAssignment(p) && p.initializer'],
  ['the padding and margin variants are not in the set', 'styleLiterals: every literal of the named properties',
    '(padding|margin)(Top|Bottom|Left|Right|Horizontal|Vertical|Start|End)?', '(padding|margin)(Top)?'],
  ['a quoted style key is not read', 'styleLiterals: both branches of a conditional',
    'const styleKeyOf = (p) => (ts.isPropertyAssignment(p) ? propertyNameText(p.name) : null);', 'const styleKeyOf = (p) => (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) ? p.name.text : null);'],
  ['a colour in a type is counted', 'colourLiterals:',
    'if (ts.isTypeNode(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isImportDeclaration(n)', 'if (ts.isImportDeclaration(n)'],
  ['a named colour a colour property takes is not counted', 'colourLiterals:',
    "for (const lit of literalsOf(value)) if (typeof lit.value === 'string') add(lit.node, name, 'colour property');", 'void value;'],
  ['a six-digit hex colour is not a colour text', 'colourLiterals:', '[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|', '[0-9a-fA-F]{3,4}|'],
  ['hsl() is not a colour text', 'colourLiterals:', '(rgba?|hsla?)', '(rgba?)'],
  ['the summary does not put the most frequent value first', 'literalSummary:', '.sort((a, b) => b[1] - a[1] ||', '.sort((a, b) => 0 ||'],
  ['a count below its baseline passes', 'countBaselineRows:', 'may only go down`, now === was, why];', 'may only go down`, now <= was, why];'],
];

console.log('');
console.log('check-source-query: mutants of the helper');
for (const [label, expected, from, to] of MUTANTS) {
  // A mutation that was not made proves nothing: a missing anchor fails here. An anchor written more than once would
  // mutate only its first place, which may not be the rule the mutant names, so it fails too.
  const places = HELPER.split(from).length - 1;
  if (places !== 1) {
    check(`mutant caught: ${label}`, false, `mutation anchor ${places === 0 ? 'not found' : `found ${places} times`} in source-query.mjs: ${from}`);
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
