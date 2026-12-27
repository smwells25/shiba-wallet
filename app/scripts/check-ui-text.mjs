// Entirely OFFLINE: the shared `Text` piece (app/src/ui/Text.tsx), React
// Native's Text drawn at one step of the type scale (src/theme-tokens.ts).
//
// Node cannot load a .tsx file or React Native, so this suite compiles
// Text.tsx with the app's own TypeScript (JSX to React's automatic runtime, as
// the app's Babel preset does), points its import of React Native at a
// stand-in module whose Text and View are plain functions, and calls the
// component. What it returns is the React element a screen would get, so the
// suite can say:
//
//   1. it is one element of React Native's Text, with no wrapper;
//   2. each variant draws at exactly its step of the type scale (size, and
//      weight where the step has one) and sets nothing else: no colour, no
//      line height;
//   3. a style the caller gives comes after the step's, so it wins, and it is
//      passed on as the same value;
//   4. every prop a screen gives React Native's Text today (read from the
//      source by jsxElementsIn), every accessibility prop and the test id
//      reach the native Text unchanged, and nothing is added (no role, no
//      variant);
//   5. Text.tsx imports only React Native's Text and the type scale, and
//      src/components.tsx exports the same Text again.
//
// Each rule is shown to catch a planted mutant of Text.tsx (or of
// components.tsx). A mutant that cannot be compiled or loaded is reported as a
// failed check, not thrown.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-ui-text.mjs

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { check, failed, passed } from './harness.mjs';
import { APP_ROOT, appSource } from './source-query.mjs';
import { exportOrigin } from './moved-code.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TEXT_REL = 'src/ui/Text.tsx';
const TOKENS_REL = 'src/theme-tokens.ts';
const COMPONENTS = 'src/components.tsx';
const json = (v) => JSON.stringify(v);
const { typeScale } = await import('../src/theme-tokens.ts');

// ---------------------------------------------------------------------------
// Compiling and loading Text.tsx (or a mutant of it)
// ---------------------------------------------------------------------------

const DIR = join(HERE, `.mutants-ui-text-${process.pid}`);
process.on('exit', () => rmSync(DIR, { recursive: true, force: true }));
mkdirSync(DIR, { recursive: true });
const STUB_FILE = join(DIR, 'react-native-stand-in.mjs');
writeFileSync(STUB_FILE, 'export function Text() { return null; }\nexport function View() { return null; }\n');
const stub = await import(pathToFileURL(STUB_FILE).href);
const appRequire = createRequire(join(APP_ROOT, 'package.json'));
/** The modules a compiled Text.tsx may import, and the file each is loaded from. */
const PROVIDED = {
  'react-native': STUB_FILE,
  'react/jsx-runtime': appRequire.resolve('react/jsx-runtime'),
  react: appRequire.resolve('react'),
};

let built = 0;
/** Text.tsx's source compiled and loaded: { Text } or { error }. */
async function load(source) {
  try {
    const out = ts.transpileModule(source, {
      fileName: 'Text.tsx',
      reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    const errors = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
    if (errors.length > 0) return { error: `does not compile: ${ts.flattenDiagnosticMessageText(errors[0].messageText, ' ')}` };
    const unknown = [];
    const code = out.outputText.replace(/(from\s+|import\s+)(["'])([^"']+)\2/g, (whole, kw, _q, spec) => {
      if (spec.startsWith('.')) {
        const rel = appSource.resolveModule(TEXT_REL, spec);
        if (rel === null) {
          unknown.push(spec);
          return whole;
        }
        return `${kw}'${pathToFileURL(join(APP_ROOT, rel)).href}'`;
      }
      if (!Object.hasOwn(PROVIDED, spec)) {
        unknown.push(spec);
        return whole;
      }
      return `${kw}'${pathToFileURL(PROVIDED[spec]).href}'`;
    });
    if (unknown.length > 0) return { error: `imports ${unknown.join(', ')}, which this suite does not provide` };
    built += 1;
    const file = join(DIR, `m${built}-Text.mjs`);
    writeFileSync(file, code);
    const mod = await import(pathToFileURL(file).href);
    if (typeof mod.Text !== 'function') return { error: 'exports no Text function' };
    return { Text: mod.Text };
  } catch (e) {
    return { error: String(e && e.message) };
  }
}

// ---------------------------------------------------------------------------
// What the checks give the component
// ---------------------------------------------------------------------------

/** Flattens a React Native style as StyleSheet.flatten does for plain objects and arrays (later entries win; falsy entries skipped). */
function flatten(style) {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten));
  return { ...style };
}

/**
 * The prop names that screens give React Native's Text today: the attributes
 * of every <Text> element of a file that imports Text from react-native, and
 * the names that the spreads on those elements carry (field labels give
 * nativeID; maskedSpokenProps and the conditional spreads give
 * accessibilityLabel, importantForAccessibility and
 * accessibilityElementsHidden). `key` is React's own and never reaches a
 * component; `style` is checked on its own.
 */
function propsScreensUse() {
  const names = new Set();
  for (const rel of appSource.scanTree('src')) {
    const fromNative = appSource.imports(rel).some((i) => i.local === 'Text' && i.module === 'react-native');
    if (!fromNative) continue;
    for (const el of appSource.jsxElements(rel, 'Text')) for (const k of el.attributes.keys()) names.add(k);
  }
  for (const k of ['nativeID', 'accessibilityLabel', 'importantForAccessibility', 'accessibilityElementsHidden']) names.add(k);
  names.delete('key');
  names.delete('style');
  return [...names].sort();
}
const SCREEN_PROPS = propsScreensUse();
/** Names the scan must find, so that a broken scan cannot make the pass-through check pass with nothing to pass. */
const MUST_FIND = ['accessibilityElementsHidden', 'accessibilityLabel', 'accessibilityLiveRegion', 'accessibilityRole', 'accessible', 'importantForAccessibility', 'numberOfLines', 'onLayout', 'onPress', 'selectable'];
/** The accessibility props of React Native's Text, and the test id. */
const ACCESSIBILITY_PROPS = ['accessible', 'accessibilityLabel', 'accessibilityHint', 'accessibilityRole', 'accessibilityState', 'accessibilityValue',
  'accessibilityActions', 'onAccessibilityAction', 'accessibilityLiveRegion', 'accessibilityElementsHidden', 'importantForAccessibility',
  'accessibilityLanguage', 'role', 'aria-label', 'aria-hidden', 'aria-busy', 'aria-disabled', 'aria-selected', 'nativeID', 'testID'];

/** A distinct value for each prop: a function for a handler, an object otherwise, so that "the same value" is identity. */
const sentinel = (name) => (/^on[A-Z]/.test(name) ? Object.assign(() => name, { sentinel: name }) : { sentinel: name });

/** Gives `names` to the component and returns the problems: a value not passed on unchanged, or a prop added. */
function passThroughProblems(Text, names, variant) {
  const given = Object.fromEntries(names.map((n) => [n, sentinel(n)]));
  const el = Text({ variant, ...given, children: 'words' });
  const out = [];
  if (!el || el.type !== stub.Text) return ['the element is not React Native\'s Text'];
  for (const n of names) if (el.props[n] !== given[n]) out.push(`${n} arrives as ${json(el.props[n])}`);
  if (el.props.children !== 'words') out.push(`children arrive as ${json(el.props.children)}`);
  const extra = Object.keys(el.props).filter((k) => !(k in given) && k !== 'children' && k !== 'style');
  if (extra.length > 0) out.push(`added: ${extra.join(', ')}`);
  return out;
}

// ---------------------------------------------------------------------------
// The checks, on the real component or a mutant (`report(name, ok, detail)`)
// ---------------------------------------------------------------------------

function runTextChecks(Text, report) {
  const attempt = (fn) => {
    try {
      return fn();
    } catch (e) {
      return [`threw: ${e && e.message}`];
    }
  };
  for (const [variant, step] of Object.entries(typeScale)) {
    const p = attempt(() => {
      const el = Text({ variant, children: 'words' });
      if (!el || el.type !== stub.Text) return [`renders ${el && el.type && el.type.name}, not React Native's Text`];
      const drawn = flatten(el.props.style);
      return json(drawn) === json({ ...step }) ? [] : [`draws ${json(drawn)}; the step is ${json(step)}`];
    });
    report(`variant ${variant}: one React Native Text drawn at exactly ${json(step)}, with no colour, line height or other style of its own`, p.length === 0, p.join('; '));
  }
  const order = attempt(() => {
    const own = { fontSize: 99, fontWeight: '300', color: 'red', lineHeight: 30 };
    const el = Text({ variant: 'title1', style: own });
    const out = [];
    if (json(flatten(el.props.style)) !== json(own)) out.push(`the caller's style gives ${json(flatten(el.props.style))}`);
    const list = el.props.style;
    if (!Array.isArray(list) || list[list.length - 1] !== own) out.push('the caller\'s style is not passed on last, as the same value');
    const nested = [{ color: 'blue' }, null, [{ fontSize: 40 }]];
    const el2 = Text({ variant: 'caption', style: nested });
    if (json(flatten(el2.props.style)) !== json({ fontSize: 40, color: 'blue' })) out.push(`a nested style array gives ${json(flatten(el2.props.style))}`);
    return out;
  });
  report('a style the caller gives comes after the step\'s, so its size, weight, colour and line height win, and it is passed on as the same value (also an array with a null in it)', order.length === 0, order.join('; '));
  const scanned = MUST_FIND.filter((n) => !SCREEN_PROPS.includes(n));
  const pass = attempt(() => passThroughProblems(Text, SCREEN_PROPS, 'title1'));
  report(`the ${SCREEN_PROPS.length} props screens give React Native's Text today (${SCREEN_PROPS.join(', ')}) and the children reach the native Text unchanged, and nothing is added`,
    scanned.length === 0 && pass.length === 0, [...scanned.map((n) => `the scan did not find ${n}`), ...pass].join('; '));
  const a11y = attempt(() => passThroughProblems(Text, ACCESSIBILITY_PROPS, 'body'));
  report(`the accessibility props and the test id (${ACCESSIBILITY_PROPS.length}) reach the native Text unchanged, and nothing is added`, a11y.length === 0, a11y.join('; '));
  const bare = attempt(() => passThroughProblems(Text, [], 'title2'));
  report('with only a variant and words, the native Text gets the words and a style, nothing else (no role for a title)', bare.length === 0, bare.join('; '));
}

/** Rule 5: what Text.tsx imports, and the re-export from components.tsx. */
function importProblems(q) {
  const out = [];
  const allowed = new Set(['react-native#Text', `${TOKENS_REL}#typeScale`]);
  for (const i of q.imports(TEXT_REL)) {
    if (i.typeOnly) continue;
    const where = i.module.startsWith('.') ? q.resolveModule(TEXT_REL, i.module) : i.module;
    if (!allowed.has(`${where}#${i.imported}`)) out.push(`Text.tsx imports ${i.imported} from ${i.module}`);
  }
  return out;
}
function reExportProblems(q) {
  const viaComponents = exportOrigin(q, COMPONENTS, 'Text');
  const own = exportOrigin(q, TEXT_REL, 'Text');
  if (own === null || own.rel !== TEXT_REL) return [`Text.tsx does not declare Text (${json(own)})`];
  if (json(viaComponents) !== json(own)) return [`components.tsx exports Text as ${json(viaComponents)}, not the one of Text.tsx ${json(own)}`];
  return [];
}

// ---------------------------------------------------------------------------
// The real component
// ---------------------------------------------------------------------------

console.log('check-ui-text: the shared Text piece (src/ui/Text.tsx)');
const SOURCE = appSource.text(TEXT_REL);
const real = await load(SOURCE);
check('Text.tsx compiles and loads under Node, with React Native replaced by a stand-in', real.error === undefined, real.error ?? '');
if (real.Text) runTextChecks(real.Text, (name, ok, detail) => check(name, ok, detail));
/** A rule's problems, or the error it threw as its one problem. */
const guarded = (rule) => {
  try {
    return rule();
  } catch (e) {
    return [`the rule threw: ${e && e.message}`];
  }
};
const imp = guarded(() => importProblems(appSource));
check('Text.tsx imports only React Native\'s Text and the type scale of src/theme-tokens.ts', imp.length === 0, imp.join('; '));
const re = guarded(() => reExportProblems(appSource));
check('src/components.tsx exports Text again, the same declaration as src/ui/Text.tsx', re.length === 0, re.join('; '));

// ---------------------------------------------------------------------------
// Mutants of Text.tsx: each must make the named check fail
// ---------------------------------------------------------------------------

console.log('check-ui-text: mutants of Text.tsx');
const MUTANTS = [
  ['a variant mapped to another size (caption drawn as footnote)', 'variant caption:',
    [['style={[typeScale[variant], style]}', "style={[typeScale[variant === 'caption' ? 'footnote' : variant], style]}"]]],
  ['a prop not passed through (numberOfLines taken out and dropped)', `the ${SCREEN_PROPS.length} props screens give`,
    [['{ variant, style, ...rest }', '{ variant, style, numberOfLines, ...rest }']]],
  ['the accessibility props dropped', 'the accessibility props',
    [['<NativeText {...rest}', '<NativeText {...Object.fromEntries(Object.entries(rest).filter(([k]) => !/^accessib|^importantForAccessibility$/.test(k)))}']]],
  ['a default colour added', 'variant body:',
    [['style={[typeScale[variant], style]}', "style={[typeScale[variant], { color: '#111111' }, style]}"]]],
  ['a line height added to the step', 'variant footnote:',
    [['style={[typeScale[variant], style]}', 'style={[{ ...typeScale[variant], lineHeight: 20 }, style]}']]],
  ['the caller\'s style put before the step\'s', 'a style the caller gives',
    [['style={[typeScale[variant], style]}', 'style={[style, typeScale[variant]]}']]],
  ['the caller\'s style copied instead of passed on', 'a style the caller gives',
    [['style={[typeScale[variant], style]}', 'style={[typeScale[variant], Array.isArray(style) ? style : { ...(style as object) }]}']]],
  ['the native Text wrapped in a View', 'variant title1:',
    [["import { Text as NativeText, type TextProps as NativeTextProps } from 'react-native';", "import { Text as NativeText, View, type TextProps as NativeTextProps } from 'react-native';"],
      ['return <NativeText {...rest} style={[typeScale[variant], style]} />;', 'return <View><NativeText {...rest} style={[typeScale[variant], style]} /></View>;']]],
  ['a header role added for the title variants', 'with only a variant and words',
    [['<NativeText {...rest}', "<NativeText accessibilityRole={variant.startsWith('title') ? 'header' : undefined} {...rest}"]]],
  ['the variant handed on to the native Text', 'with only a variant and words',
    [['<NativeText {...rest}', '<NativeText variant={variant} {...rest}']]],
];
for (const [label, expected, pairs] of MUTANTS) {
  let source = SOURCE;
  const missing = pairs.filter(([from]) => !source.includes(from));
  if (missing.length > 0) {
    check(`mutant caught: ${label} (by "${expected}…")`, false, `the mutant could not be built: mutation anchor not found in ${TEXT_REL}: ${missing[0][0]}`);
    continue;
  }
  for (const [from, to] of pairs) source = source.replace(from, to);
  const m = await load(source);
  if (m.error !== undefined) {
    check(`mutant caught: ${label} (by "${expected}…")`, false, `the mutant could not be built: ${m.error}`);
    continue;
  }
  const failing = [];
  try {
    runTextChecks(m.Text, (name, ok) => {
      if (!ok) failing.push(name);
    });
  } catch (e) {
    failing.push(`(the checks threw: ${e && e.message})`);
  }
  check(`mutant caught: ${label} (by "${expected}…")`, failing.some((n) => n.startsWith(expected)), `failing: ${json(failing)}`);
}

console.log('check-ui-text: mutants of the imports and the re-export');
{
  const edit = (rel, from, to) => {
    const text = appSource.text(rel);
    return text.includes(from) ? appSource.withOverlay({ [rel]: text.replace(from, to) }) : null;
  };
  const m1 = edit(TEXT_REL, "import { typeScale } from '../theme-tokens';", "import { typeScale } from '../theme-tokens';\nimport { useTheme } from '../theme';");
  check('mutant caught: Text.tsx taking the theme (a colour of its own could follow)', m1 !== null && guarded(() => importProblems(m1)).length > 0, m1 === null ? 'the mutant could not be built: anchor not found' : '');
  const m2 = edit(COMPONENTS, "export { Text } from './ui/Text';\n", '');
  check('mutant caught: components.tsx no longer exporting Text', m2 !== null && guarded(() => reExportProblems(m2)).length > 0, m2 === null ? 'the mutant could not be built: anchor not found' : '');
  const m3 = edit(COMPONENTS, "export { Text } from './ui/Text';\n", "export { Text } from 'react-native';\n");
  check('mutant caught: components.tsx exporting React Native\'s Text under the name', m3 !== null && guarded(() => reExportProblems(m3)).length > 0, m3 === null ? 'the mutant could not be built: anchor not found' : '');
}

console.log('');
console.log(`check-ui-text: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
