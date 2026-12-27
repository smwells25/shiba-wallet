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
import * as real from './source-query.mjs';

let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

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
}

// ---------------------------------------------------------------------------
// The real helper
// ---------------------------------------------------------------------------

console.log('check-source-query: the helper on in-memory fixtures');
await runChecks(real, check);

// The default instance reads the app's own sources.
check('appSource: the default query reads app/ (it finds src/components.tsx\'s switchColors)',
  real.appSource.findFunction('src/components.tsx', 'switchColors').name === 'switchColors');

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
  ['{ stopAt } is ignored', 'reach: { stopAt }', 'if (!names.some((n) => stop.has(n))) follow(b, step);', 'follow(b, step);'],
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
