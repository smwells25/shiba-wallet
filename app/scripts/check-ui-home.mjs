// Entirely OFFLINE: the home of the shared user-interface pieces (app/src/ui),
// the shared sizes (app/src/theme-tokens.ts), and the helper
// scripts/moved-code.mjs that these checks are written with.
//
// The shared pieces of src/components.tsx (Button, WarningBox and its speech
// context, the field-label helpers, switchColors and screenStyle) live in
// files under src/ui, and src/components.tsx exports them again so that every
// import of '../components' keeps working. The stylesheet that the confirm and
// form screens of Staking, Lend, Bridge and the wallet handle share lives in
// src/ui/confirm-styles.ts (as `confirmStyles`); StakingViews.tsx exports it
// again under its old name `stakingStyles`. None of this is meant to change
// what a user sees or hears, and Node cannot load a .tsx file, so this suite
// shows it by structure:
//
//   1. src/components.tsx and StakingViews.tsx still export every name they
//      exported, and each moved name is the SAME declaration as the one its
//      new file exports (exportOrigin), not a copy;
//   2. every declaration, moved or not, has the text it had before
//      (fixtures/ui-home-before.json, recorded from the two files before the
//      move), and every name a file imports is the same export of the same
//      file as before;
//   3. every stylesheet involved has its earlier value, key for key;
//      where a font size or weight is now named by a step of the type scale
//      (`typeScale.<step>.fontSize`; this happens in the confirm stylesheet,
//      in StakingViews' own styles and in the styles of components.tsx), the
//      step's value as loaded is compared,
//      and only the places that scripts/fixtures/type-scale.json records as
//      moved may differ, each from its recorded size to its recorded size
//      (check-type-scale.mjs holds that list); two styles left their
//      stylesheet for the shared Screen and Card pieces (the confirm
//      screens' `content`, now the layout `confirmContent` of
//      confirm-styles.ts, and StakingViews' `card`, now its layout `CARD`):
//      each layout, read with its tokens as loaded and drawn by the piece's
//      own style function, is the style it replaced, key for key, and the
//      stylesheet no longer has that style (check-ui-containers.mjs holds
//      every screen that draws them);
//   4. the screens that borrowed the stylesheet take it from src/ui;
//   5. the tokens hold their values and the module imports nothing;
//   6. the two moved functions that Node can load behave as written.
//
// Each rule is shown to catch a mutant (an overlay of the source tree; no
// file is written). Then the helper is checked on small in-memory sources,
// and each mutant of the helper must make one named check fail.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-ui-home.mjs

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { APP_ROOT, appSource } from './source-query.mjs';
import * as realHelper from './moved-code.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BEFORE = JSON.parse(readFileSync(join(HERE, 'fixtures', 'ui-home-before.json'), 'utf8'));
/** The places whose font size names a step of the type scale, with the size each had before and has now. */
const TYPE_SCALE_LIST = JSON.parse(readFileSync(join(HERE, 'fixtures', 'type-scale.json'), 'utf8'));
const TOKENS_MODULE = await import('../src/theme-tokens.ts');
const { typeScale: SCALE } = TOKENS_MODULE;
const { screenContentStyle } = await import('../src/ui/screen-style.ts');
const { cardStyle } = await import('../src/ui/card-style.ts');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const json = (v) => JSON.stringify(v);

const COMPONENTS = 'src/components.tsx';
const STAKING_VIEWS = 'src/screens/StakingViews.tsx';
const CONFIRM_STYLES = 'src/ui/confirm-styles.ts';

/** Each name that moved out of components.tsx, and the file under src/ui that declares it now. */
const MOVED = {
  Button: 'src/ui/Button.tsx',
  WarningSpeechContext: 'src/ui/WarningBox.tsx',
  WarningBox: 'src/ui/WarningBox.tsx',
  switchColors: 'src/ui/switch-colors.ts',
  FieldA11y: 'src/ui/field-labels.tsx',
  fieldA11y: 'src/ui/field-labels.tsx',
  FieldLabel: 'src/ui/field-labels.tsx',
  useFieldLabels: 'src/ui/field-labels.tsx',
  HiddenFieldLabel: 'src/ui/field-labels.tsx',
  screenStyle: 'src/ui/screen-style.ts',
};
const UI_FILES = [...new Set(Object.values(MOVED)), CONFIRM_STYLES];

/**
 * The styles of StakingViews' label-and-value row and network badge, which
 * left its stylesheet when those were shared (src/ui/DetailRow.tsx and
 * NetworkBadge.tsx): each is now the named style of a shared look, whose
 * value, with the type scale as loaded, must be the style's value before.
 * The row's monospaced font is the look file's `mono`.
 */
const ROW_LOOKS = 'src/ui/detail-row-looks.ts';
const BADGE_LOOKS = 'src/ui/network-badge-looks.ts';
const LEFT_FOR_SHARED_LOOKS = [
  { style: 'badge', to: BADGE_LOOKS, as: 'bannerBadge' },
  { style: 'badgeText', to: BADGE_LOOKS, as: 'bannerText' },
  { style: 'row', to: ROW_LOOKS, as: 'strongRow' },
  { style: 'rowLabel', to: ROW_LOOKS, as: 'strongLabel' },
  { style: 'rowValue', to: ROW_LOOKS, as: 'strongValue' },
  { style: 'rowSub', to: ROW_LOOKS, as: 'strongSub' },
];

/** The screens that use the shared confirm stylesheet, each under the local name `styles`. */
const BORROWERS = [
  'src/screens/BridgeScreen.tsx',
  'src/screens/HandleScreen.tsx',
  'src/screens/LendScreen.tsx',
  'src/screens/LendViews.tsx',
  'src/screens/StakingScreen.tsx',
];

// ---------------------------------------------------------------------------
// The rules, each a function of a source query so it can run on a mutant
// ---------------------------------------------------------------------------

/** Rule 1: the old paths export what they did, and each moved name is the new file's own declaration. */
function bindingProblems(q, h = realHelper) {
  const out = [];
  for (const rel of [COMPONENTS, STAKING_VIEWS]) {
    const now = h.exportedNames(q, rel);
    const lost = BEFORE.exports[rel].filter((n) => !now.includes(n));
    if (lost.length > 0) out.push(`${rel} no longer exports ${lost.join(', ')}`);
  }
  for (const [name, file] of Object.entries(MOVED)) {
    const viaOld = h.exportOrigin(q, COMPONENTS, name);
    const viaNew = h.exportOrigin(q, file, name);
    if (viaNew === null || viaNew.rel !== file) out.push(`${file} does not declare ${name} (${json(viaNew)})`);
    else if (!same(viaOld, viaNew)) out.push(`components.tsx exports ${name} from ${json(viaOld)}, not the declaration in ${file} ${json(viaNew)}`);
  }
  for (const name of BEFORE.exports[COMPONENTS].filter((n) => !(n in MOVED))) {
    const origin = h.exportOrigin(q, COMPONENTS, name);
    if (origin === null || origin.rel !== COMPONENTS) out.push(`${name} is no longer declared in components.tsx (${json(origin)})`);
  }
  const old = h.exportOrigin(q, STAKING_VIEWS, 'stakingStyles');
  const moved = h.exportOrigin(q, CONFIRM_STYLES, 'confirmStyles');
  if (moved === null || moved.rel !== CONFIRM_STYLES) out.push(`confirm-styles.ts does not declare confirmStyles (${json(moved)})`);
  else if (!same(old, moved)) out.push(`StakingViews exports stakingStyles from ${json(old)}, not confirmStyles of confirm-styles.ts ${json(moved)}`);
  return out;
}

/**
 * The styles that left a stylesheet for a layout of the shared Screen and
 * Card pieces: the file and stylesheet, the style's name, the const that
 * holds the layout now, and the piece's style function that draws it.
 */
const LEFT_FOR_LAYOUTS = [
  { rel: 'src/ui/confirm-styles.ts', sheet: 'confirmStyles', style: 'content', layout: 'confirmContent', draw: (l) => screenContentStyle(l) },
  { rel: 'src/screens/StakingViews.tsx', sheet: 'styles', style: 'card', layout: 'CARD', draw: (l) => cardStyle(l) },
];

/**
 * The value of a layout const of `rel` (`const name: Type = { … }`, exported
 * or not): numbers and strings as written, and each `<group>.<name>` of a
 * group imported from src/theme-tokens.ts read from `tokens`. Anything else
 * is refused with an error, so a value that cannot be read is never compared
 * as nothing.
 */
function layoutValue(q, rel, name, tokens = TOKENS_MODULE) {
  const decls = [];
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer) decls.push(n);
    ts.forEachChild(n, visit);
  };
  visit(q.parse(rel));
  if (decls.length !== 1) throw new Error(`${rel}: ${decls.length} declarations of ${name}`);
  let init = decls[0].initializer;
  while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression;
  if (!ts.isObjectLiteralExpression(init)) throw new Error(`${rel}: ${name} is not an object literal`);
  const fromTokens = new Set(q.imports(rel).filter((i) => !i.typeOnly && q.resolveModule(rel, i.module) === TOKENS_REL).map((i) => i.local));
  const out = {};
  for (const p of init.properties) {
    if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name)) throw new Error(`${rel}: ${name} has a property that cannot be read`);
    const v = p.initializer;
    if (ts.isNumericLiteral(v)) out[p.name.text] = Number(v.text);
    else if (ts.isStringLiteral(v)) out[p.name.text] = v.text;
    else if (ts.isPropertyAccessExpression(v) && ts.isIdentifier(v.expression) && fromTokens.has(v.expression.text) &&
      Object.hasOwn(tokens[v.expression.text] ?? {}, v.name.text)) out[p.name.text] = tokens[v.expression.text][v.name.text];
    else throw new Error(`${rel}: ${name}.${p.name.text} is ${v.getText()}, which this rule cannot read`);
  }
  return out;
}

/** The styles of LEFT_FOR_LAYOUTS: each drawn now from its layout, against its value before; and none left in its stylesheet. */
function layoutProblems(q, sheetNow, rel, sheet, wasValue, tokens = TOKENS_MODULE) {
  const out = [];
  for (const m of LEFT_FOR_LAYOUTS.filter((x) => x.rel === rel && x.sheet === sheet)) {
    if (Object.hasOwn(sheetNow, m.style)) out.push(`${rel} ${sheet}.${m.style} is still in the stylesheet; it is drawn from ${m.layout} now`);
    let drawn;
    try {
      drawn = m.draw(layoutValue(q, rel, m.layout, tokens));
    } catch (e) {
      out.push(String(e.message));
      continue;
    }
    const sorted = (o) => JSON.stringify(Object.fromEntries(Object.entries(o ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))));
    if (sorted(drawn) !== sorted(wasValue[m.style])) out.push(`${rel} ${m.layout} draws ${sorted(drawn)}; ${sheet}.${m.style} was ${sorted(wasValue[m.style])}`);
  }
  return out;
}

/** A stylesheet's value before without the styles that left it for a layout. */
function withoutLayouts(value, rel, sheet) {
  const out = { ...value };
  for (const m of LEFT_FOR_LAYOUTS.filter((x) => x.rel === rel && x.sheet === sheet)) delete out[m.style];
  return out;
}

/** Rule 2a: every declaration has the text it had before the move. */
function textProblems(q, h = realHelper) {
  const out = [];
  for (const [name, text] of Object.entries(BEFORE.declarations[COMPONENTS])) {
    const rel = MOVED[name] ?? COMPONENTS;
    let now;
    try {
      now = h.declarationText(q, rel, name);
    } catch (e) {
      out.push(String(e.message));
      continue;
    }
    if (now !== text) out.push(`${name} in ${rel} differs from its text before the move`);
  }
  // The confirm screens' content style left the stylesheet for the layout
  // confirmContent (rule 3 compares its values), so the text before is read
  // without it; the entry must be found there.
  const CONTENT_BEFORE = 'content: { padding: 16, gap: 14, paddingBottom: 48 }, ';
  const beforeText = BEFORE.declarations[STAKING_VIEWS].stakingStyles;
  if (!beforeText.includes(CONTENT_BEFORE)) out.push('the record of stakingStyles before has no content style to leave out');
  const oldStyles = beforeText.replace(CONTENT_BEFORE, '').replace('export const stakingStyles =', 'export const confirmStyles =');
  const nowStyles = withTokensAsBefore(h.declarationText(q, CONFIRM_STYLES, 'confirmStyles'), CONFIRM_STYLES, 'confirmStyles');
  if (nowStyles !== oldStyles) out.push(`confirmStyles differs from stakingStyles before the move (its type-scale steps read as the literals they replaced, its content style left for confirmContent): ${nowStyles}`);
  for (const rel of [ROW_LOOKS, CONFIRM_STYLES]) {
    if (h.declarationText(q, rel, 'mono') !== BEFORE.declarations[STAKING_VIEWS].mono) out.push(`mono in ${rel} differs from mono before the move`);
  }
  return out;
}

/**
 * Rule 2b: each name a moved file (and components.tsx) imports is the same
 * export of the same file that components.tsx (for confirm-styles.ts,
 * StakingViews.tsx) imported under that name before; components.tsx may in
 * addition import a moved name from the file under src/ui that declares it.
 */
function importProblems(q, h = realHelper) {
  const out = [];
  const compare = (rel, beforeRel, allowMoved, added = {}) => {
    for (const [local, target] of h.importTargets(q, rel)) {
      const before = BEFORE.imports[beforeRel][local];
      if (target === before) continue;
      if (added[local] === target) continue;
      if (allowMoved && MOVED[local] && target === `${MOVED[local]}#${local}`) continue;
      out.push(`${rel} imports ${local} as ${target}; before the move it was ${before ?? 'not imported'}`);
    }
  };
  for (const rel of new Set(Object.values(MOVED))) compare(rel, COMPONENTS, false);
  // The confirm stylesheet names the steps of the type scale for its font
  // sizes, and its content layout names spacing tokens and its type.
  compare(CONFIRM_STYLES, STAKING_VIEWS, false, { typeScale: `${TOKENS_REL}#typeScale`, layout: `${TOKENS_REL}#layout`, space: `${TOKENS_REL}#space`,
    ScreenLayout: 'src/ui/screen-style.ts#ScreenLayout' });
  // components.tsx names the steps of the type scale for its own font sizes.
  compare(COMPONENTS, COMPONENTS, true, { typeScale: `${TOKENS_REL}#typeScale` });
  return out;
}

/** The stylesheets of the files involved, by '<file>#<name>'. */
function stylesNow(q, h = realHelper) {
  const read = (rel, name) => h.styleSheetLiteral(q, rel, name);
  return {
    components: [read('src/ui/Button.tsx', 'styles'), read('src/ui/WarningBox.tsx', 'styles'), read(COMPONENTS, 'styles')],
    confirm: read(CONFIRM_STYLES, 'confirmStyles'),
    stakingOwn: read(STAKING_VIEWS, 'styles'),
  };
}

/** Rule 3: every stylesheet has its value from before the move, key for key and in the same order. */
function styleProblems(q, h = realHelper, scale = SCALE, tokens = TOKENS_MODULE) {
  const out = [];
  const now = stylesNow(q, h);
  const keys = now.components.flatMap((s) => Object.keys(s));
  if (new Set(keys).size !== keys.length) out.push(`a style name is defined in two of Button.tsx, WarningBox.tsx and components.tsx: ${keys.join(', ')}`);
  // components.tsx's own styles name steps of the type scale; Button's and
  // WarningBox's (under src/ui) are compared as written.
  const [buttonStyles, warningStyles, componentsOwn] = now.components;
  const joined = Object.assign({}, buttonStyles, warningStyles, resolvedSteps(componentsOwn, COMPONENTS, 'styles', scale, out));
  const joinedWas = withListedMoves(BEFORE.styles['src/components.tsx#styles'], COMPONENTS, 'styles', out);
  if (!same(joined, joinedWas)) out.push(`the styles of Button, WarningBox and components.tsx differ from components.tsx's styles before (with the type-scale list's moves): ${json(joined)}`);
  const confirmNow = resolvedSteps(now.confirm, CONFIRM_STYLES, 'confirmStyles', scale, out);
  const confirmWas = withListedMoves(BEFORE.styles['src/screens/StakingViews.tsx#stakingStyles'], CONFIRM_STYLES, 'confirmStyles', out);
  out.push(...layoutProblems(q, confirmNow, CONFIRM_STYLES, 'confirmStyles', confirmWas, tokens));
  if (!same(confirmNow, withoutLayouts(confirmWas, CONFIRM_STYLES, 'confirmStyles'))) out.push(`confirmStyles differs from stakingStyles before (with the type-scale list's moves, without the content style that left for confirmContent): ${json(confirmNow)}`);
  const ownNow = resolvedSteps(now.stakingOwn, STAKING_VIEWS, 'styles', scale, out);
  const ownWasAll = withListedMoves(BEFORE.styles['src/screens/StakingViews.tsx#styles'], STAKING_VIEWS, 'styles', out);
  const ownWas = Object.fromEntries(Object.entries(ownWasAll).filter(([name]) => !LEFT_FOR_SHARED_LOOKS.some((m) => m.style === name)));
  for (const m of LEFT_FOR_SHARED_LOOKS) {
    const there = resolvedSteps(h.styleSheetLiteral(q, m.to, 'styles'), m.to, 'styles', scale, out)[m.as];
    if (!same(there, ownWasAll[m.style])) out.push(`StakingViews.tsx's ${m.style} before (${json(ownWasAll[m.style])}) is not ${m.to} styles.${m.as} (${json(there)})`);
  }
  out.push(...layoutProblems(q, ownNow, STAKING_VIEWS, 'styles', ownWas, tokens));
  if (!same(ownNow, withoutLayouts(ownWas, STAKING_VIEWS, 'styles'))) out.push(`StakingViews.tsx's own styles changed (with the type-scale list's moves, without the card style that left for CARD and the row and badge styles that left for the shared looks): ${json(ownNow)}`);
  return out;
}

/** The type-scale list's place for one style of a stylesheet, or undefined. */
const listedPlace = (rel, sheet, name) => TYPE_SCALE_LIST.places.find((p) => p.file === rel && p.place === `${sheet}.${name}`);
const STEP_REFERENCE = /^typeScale\.([A-Za-z0-9]+)\.(fontSize|fontWeight)$/;

/**
 * A stylesheet's value (styleSheetLiteral) with each `typeScale.<step>.fontSize`
 * or `.fontWeight` replaced by the step's value in `scale`. A step named where
 * the type-scale list has no place, or another step than the list's, is a
 * problem added to `out`.
 */
function resolvedSteps(sheetValue, rel, sheet, scale, out) {
  const result = {};
  for (const [name, style] of Object.entries(sheetValue)) {
    result[name] = {};
    for (const [prop, value] of Object.entries(style)) {
      const m = value && typeof value === 'object' && typeof value.expr === 'string' ? STEP_REFERENCE.exec(value.expr) : null;
      if (m === null) {
        result[name][prop] = value;
        continue;
      }
      const place = listedPlace(rel, sheet, name);
      if (!place || place.step !== m[1]) out.push(`${rel} ${sheet}.${name}.${prop} names typeScale.${m[1]}; the type-scale list says ${place ? place.step : 'nothing'}`);
      result[name][prop] = scale[m[1]]?.[m[2]];
    }
  }
  return result;
}

/** A stylesheet's value before, with each size the type-scale list records as moved set to its size now (its size before must be the list's). */
function withListedMoves(beforeValue, rel, sheet, out) {
  const result = JSON.parse(JSON.stringify(beforeValue));
  for (const place of TYPE_SCALE_LIST.places) {
    if (place.file !== rel || !place.place.startsWith(`${sheet}.`) || place.before.fontSize === place.now.fontSize) continue;
    const name = place.place.slice(sheet.length + 1);
    if (result[name]?.fontSize !== place.before.fontSize) out.push(`${rel} ${place.place}: the type-scale list moves ${place.before.fontSize}, but the size before was ${result[name]?.fontSize}`);
    else result[name].fontSize = place.now.fontSize;
  }
  return result;
}

/**
 * The normalized text of a stylesheet declaration with each type-scale step it
 * names written as the literal it replaced (the type-scale list's size and
 * weight before, for that style), so that it can be compared with the text
 * before the steps were named.
 */
function withTokensAsBefore(text, rel, sheet) {
  return text.replace(/([A-Za-z0-9_]+): \{([^{}]*)\}/g, (whole, name, body) => {
    const place = listedPlace(rel, sheet, name);
    if (!place) return whole;
    return `${name}: {${body.replace(/typeScale\.([A-Za-z0-9]+)\.(fontSize|fontWeight)/g, (ref, step, prop) => {
      if (step !== place.step) return ref;
      return prop === 'fontSize' ? String(place.before.fontSize) : `'${place.before.fontWeight}'`;
    })}}`;
  });
}

/** Rule 4: every borrower takes `styles` from confirm-styles.ts, and nothing imports stakingStyles any more. */
function borrowerProblems(q, h = realHelper) {
  const out = [];
  for (const rel of BORROWERS) {
    const target = h.importTargets(q, rel).get('styles');
    if (target !== `${CONFIRM_STYLES}#confirmStyles`) out.push(`${rel} takes styles from ${target}`);
  }
  for (const rel of q.scanTree('src')) {
    for (const i of q.imports(rel)) {
      if (i.imported === 'stakingStyles') out.push(`${rel}:${i.line} still imports stakingStyles`);
      if (i.imported === 'confirmStyles' && q.resolveModule(rel, i.module) !== CONFIRM_STYLES) out.push(`${rel}:${i.line} imports confirmStyles from ${i.module}`);
    }
  }
  return out;
}

const TOKENS_REL = 'src/theme-tokens.ts';

/** The values of the tokens: every one is a value the stylesheets already use (counted when the module was written). */
const TOKENS = {
  fontWeight: { regular: '400', semibold: '600', bold: '700' },
  typeScale: {
    display: { fontSize: 32, fontWeight: '700' },
    title1: { fontSize: 24, fontWeight: '700' },
    title2: { fontSize: 20, fontWeight: '700' },
    title3: { fontSize: 18, fontWeight: '700' },
    headline: { fontSize: 16, fontWeight: '700' },
    bodyStrong: { fontSize: 16, fontWeight: '600' },
    body: { fontSize: 15 },
    callout: { fontSize: 14 },
    footnote: { fontSize: 13 },
    caption: { fontSize: 12 },
    tag: { fontSize: 11, fontWeight: '700' },
  },
  lineHeight: { body: 21, callout: 20, footnote: 19, caption: 17 },
  space: { hair: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  layout: { gutterForm: 24, gutterList: 16, cardGap: 8, rowPaddingBottom: 8, bottomInset: 48 },
  radius: { sm: 6, md: 10, lg: 12, xl: 18, round: 999 },
  opacity: { pressed: 0.8, disabled: 0.4 },
};

const tokenProblems = (mod) => {
  const names = Object.keys(mod).sort();
  if (!same(names, Object.keys(TOKENS).sort())) return [`the module exports ${names.join(', ')}`];
  return Object.keys(TOKENS).filter((k) => !same(mod[k], TOKENS[k])).map((k) => `${k} is ${json(mod[k])}`);
};

/** Rule 5b: the tokens module loads nothing, so Node can load it as the checks load the palette. */
function tokenClosureProblems(q) {
  const c = q.importClosure(TOKENS_REL);
  return [...c.packages.map((p) => `${p.rel}:${p.line} imports ${p.module}`), ...c.files.filter((f) => f !== TOKENS_REL).map((f) => `loads ${f}`), ...c.dynamic.map((d) => `${d.rel}:${d.line} loads ${d.spec}`)];
}

// ---------------------------------------------------------------------------
// 1-4. The moved code, on the real tree and on mutants
// ---------------------------------------------------------------------------

console.log('check-ui-home: the shared pieces moved to src/ui and the shared confirm stylesheet');
{
  const q = appSource;
  const b = bindingProblems(q);
  check(`components.tsx and StakingViews.tsx export every name they exported (${BEFORE.exports[COMPONENTS].length} and ${BEFORE.exports[STAKING_VIEWS].length}), and each of the ${Object.keys(MOVED).length} names moved out of components.tsx, and stakingStyles, is the declaration of its file under src/ui`,
    b.length === 0, b.join('; '));
  const t = textProblems(q);
  check(`every declaration of components.tsx (${Object.keys(BEFORE.declarations[COMPONENTS]).length}), moved or not, and the confirm stylesheet with its mono font, have their text from before the move (normalized; comments aside; the stylesheet's type-scale steps read as the literals the type-scale list says they replaced)`,
    t.length === 0, t.join('; '));
  const i = importProblems(q);
  check('every name the moved files and components.tsx import is the same export of the same file as before the move',
    i.length === 0, i.join('; '));
  const s = styleProblems(q);
  check(`the stylesheets have their values from before: Button's, WarningBox's and components.tsx's together are components.tsx's styles, confirmStyles is stakingStyles, StakingViews' own styles unchanged; type-scale steps read as loaded, and only the ${TYPE_SCALE_LIST.places.filter((p) => p.before.fontSize !== p.now.fontSize && [CONFIRM_STYLES, STAKING_VIEWS, COMPONENTS].includes(p.file)).length} moves of the type-scale list applied`,
    s.length === 0, s.join('; '));
  const w = borrowerProblems(q);
  check(`the ${BORROWERS.length} screens that borrowed Staking's stylesheet take it from src/ui/confirm-styles.ts; no file imports stakingStyles`,
    w.length === 0, w.join('; '));

  // The mutants: each is an overlay of one file. A mutant whose anchor is
  // gone, or whose rule throws, is a failed check that says so.
  const edit = (rel, from, to) => {
    const text = q.text(rel);
    if (!text.includes(from)) throw new Error(`the mutant could not be built: mutation anchor not found in ${rel}: ${from}`);
    return q.withOverlay({ [rel]: text.replace(from, to) });
  };
  const mutantCheck = (label, found) => {
    let problems;
    try {
      problems = found();
    } catch (e) {
      check(label, false, String(e && e.message));
      return;
    }
    check(label, problems.length > 0, 'no problem found');
  };
  mutantCheck('…mutant caught: components.tsx declaring its own copy of Button instead of exporting the one in src/ui',
    () => bindingProblems(edit(COMPONENTS, "export { Button } from './ui/Button';", `${BEFORE.declarations[COMPONENTS].Button}`)));
  mutantCheck('…mutant caught: components.tsx no longer exporting useFieldLabels',
    () => bindingProblems(edit(COMPONENTS, 'fieldA11y, HiddenFieldLabel, useFieldLabels }', 'fieldA11y, HiddenFieldLabel }')));
  mutantCheck('…mutant caught: StakingViews declaring its own copy of the stylesheet instead of exporting the shared one',
    () => bindingProblems(edit(STAKING_VIEWS, "export { confirmStyles as stakingStyles } from '../ui/confirm-styles';", BEFORE.declarations[STAKING_VIEWS].stakingStyles)));
  mutantCheck('…mutant caught: Button pressed at another opacity (its text differs from before)',
    () => textProblems(edit('src/ui/Button.tsx', 'pressed ? 0.75 : 1', 'pressed ? 0.8 : 1')));
  mutantCheck('…mutant caught: WarningBox no longer speaking its sentence as a warning (its text differs from before)',
    () => textProblems(edit('src/ui/WarningBox.tsx', '<Text {...spokenProps} style', '<Text style')));
  mutantCheck('…mutant caught: TestNetworksOnlyCard, which stayed in components.tsx, changed on the way',
    () => textProblems(edit(COMPONENTS, "style ?? styles.readinessCard", "styles.readinessCard")));
  mutantCheck('…mutant caught: WarningBox taking spokenWarningText from another module',
    () => importProblems(edit('src/ui/WarningBox.tsx', "import { createAnnounceFocus, spokenWarningText, type AnnounceFocus } from '../a11y';",
      "import { createAnnounceFocus, type AnnounceFocus } from '../a11y';\nimport { spokenWarningText } from '../i18n/index.ts';")));
  mutantCheck('…mutant caught: a wrapped button label no longer centred (Button\'s stylesheet differs)',
    () => styleProblems(edit('src/ui/Button.tsx', "    textAlign: 'center',\n", '')));
  mutantCheck('…mutant caught: one value of the confirm stylesheet changed (the center\'s gap 10 to 12)',
    () => styleProblems(edit(CONFIRM_STYLES, "center: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 12 }", "center: { alignItems: 'center', justifyContent: 'center', gap: 12, padding: 12 }")));
  mutantCheck('…mutant caught: the monospace font of the confirm stylesheet changed',
    () => styleProblems(edit(CONFIRM_STYLES, "default: 'monospace'", "default: 'serif'")));
  mutantCheck('…mutant caught: the warning style defined in both WarningBox.tsx and components.tsx',
    () => styleProblems(edit(COMPONENTS, '  readinessCard: {', '  warning: {\n    borderRadius: 12,\n    borderWidth: 1,\n    padding: 14,\n  },\n  readinessCard: {')));
  // The font sizes and weights named by steps of the type scale: the rules
  // compare the steps' values, and only the moves the type-scale list records.
  const caught = (label, rule, rel, from, to) => {
    const text = q.text(rel);
    if (!text.includes(from)) {
      check(`…mutant caught: ${label}`, false, `the mutant could not be built: mutation anchor not found in ${rel}: ${from}`);
      return;
    }
    let found;
    try {
      found = rule(q.withOverlay({ [rel]: text.replace(from, to) }));
    } catch (e) {
      check(`…mutant caught: ${label}`, false, `the rule threw on the mutant: ${e && e.message}`);
      return;
    }
    check(`…mutant caught: ${label}`, found.length > 0, 'no problem found');
  };
  caught('a size of the confirm stylesheet moved that the type-scale list does not move (hint from footnote 13 to callout 14; its values differ)', styleProblems,
    CONFIRM_STYLES, '  hint: { fontSize: typeScale.footnote.fontSize,', '  hint: { fontSize: typeScale.callout.fontSize,');
  caught('the same move of hint, seen by the text rule', textProblems,
    CONFIRM_STYLES, '  hint: { fontSize: typeScale.footnote.fontSize,', '  hint: { fontSize: typeScale.callout.fontSize,');
  caught('a size written as a number again but not the one before (successTitle 22)', styleProblems,
    CONFIRM_STYLES, 'successTitle: { fontSize: typeScale.title1.fontSize,', 'successTitle: { fontSize: 22,');
  caught('a value of StakingViews\' own styles changed (the quote\'s line height 20 to 22)', styleProblems,
    STAKING_VIEWS, '  quote: { fontSize: typeScale.callout.fontSize, lineHeight: 20,', '  quote: { fontSize: typeScale.callout.fontSize, lineHeight: 22,');
  caught('a size of StakingViews\' row moved to another step in the shared look that holds it now (rowSub, strongSub, from footnote 13 to caption 12)', styleProblems,
    ROW_LOOKS, '  strongSub: { fontSize: typeScale.footnote.fontSize,', '  strongSub: { fontSize: typeScale.caption.fontSize,');
  caught('a value of StakingViews\' badge changed in the shared look that holds it now (the banner badge\'s padding 12 to 10)', styleProblems,
    BADGE_LOOKS, '  bannerBadge: { borderRadius: 12, borderWidth: 1.5, padding: 12,', '  bannerBadge: { borderRadius: 12, borderWidth: 1.5, padding: 10,');
  caught('the monospaced font of StakingViews\' rows changed in the shared look that holds it now', textProblems,
    ROW_LOOKS, "const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });", "const mono = Platform.select({ ios: 'Courier', default: 'monospace' });");
  caught('StakingViews\' card title put back at 15 bold (the type-scale list moves it to 16)', styleProblems,
    STAKING_VIEWS, '  cardTitle: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight },', "  cardTitle: { fontSize: typeScale.body.fontSize, fontWeight: '700' },");
  // The two styles that left their stylesheet for a layout of Screen or Card.
  caught('the confirm screens\' content layout changed (gap 14 to 16)', styleProblems,
    CONFIRM_STYLES, 'export const confirmContent: ScreenLayout = { padding: space.lg, gap: 14,', 'export const confirmContent: ScreenLayout = { padding: space.lg, gap: 16,');
  caught('the confirm screens\' content layout naming another token (padding space.lg 16 as space.xl 24)', styleProblems,
    CONFIRM_STYLES, 'export const confirmContent: ScreenLayout = { padding: space.lg,', 'export const confirmContent: ScreenLayout = { padding: space.xl,');
  caught('the content style put back into the confirm stylesheet beside its layout', styleProblems,
    CONFIRM_STYLES, 'export const confirmStyles = StyleSheet.create({\n', 'export const confirmStyles = StyleSheet.create({\n  content: { padding: 16, gap: 14, paddingBottom: 48 },\n');
  caught('StakingViews\' card layout changed (padding 14 to 12)', styleProblems,
    STAKING_VIEWS, 'const CARD: CardLayout = { borderRadius: radius.lg, padding: 14,', 'const CARD: CardLayout = { borderRadius: radius.lg, padding: 12,');
  caught('StakingViews\' card layout naming a value the rule cannot read (a padding computed at run time)', styleProblems,
    STAKING_VIEWS, 'const CARD: CardLayout = { borderRadius: radius.lg, padding: 14,', 'const CARD: CardLayout = { borderRadius: radius.lg, padding: Math.max(14, 0),');
  {
    let changedTokens;
    try {
      changedTokens = styleProblems(q, realHelper, SCALE, { ...TOKENS_MODULE, layout: { ...TOKENS_MODULE.layout, bottomInset: 40 } });
    } catch (e) {
      changedTokens = [];
    }
    check('…mutant caught: a token under the confirm screens\' content layout changed (layout.bottomInset 48 to 40)', changedTokens.length > 0, 'no problem found, or the rule threw');
  }
  caught('the confirm stylesheet taking typeScale from another module', importProblems,
    CONFIRM_STYLES, "import { layout, space, typeScale } from '../theme-tokens';", "import { layout, space } from '../theme-tokens';\nimport { typeScale } from '../theme';");
  caught('a size of components.tsx moved to another step (the readiness card\'s hint from footnote 13 to caption 12)', styleProblems,
    COMPONENTS, '  readinessHint: {\n    fontSize: typeScale.footnote.fontSize,', '  readinessHint: {\n    fontSize: typeScale.caption.fontSize,');
  caught('a size of components.tsx written as a number again but not the one before (the readiness card\'s title 16)', styleProblems,
    COMPONENTS, '  readinessTitle: {\n    fontSize: typeScale.body.fontSize,', '  readinessTitle: {\n    fontSize: 16,');
  caught('another value of components.tsx\'s styles changed (the readiness card\'s body line height 20 to 22)', styleProblems,
    COMPONENTS, '    fontSize: typeScale.callout.fontSize,\n    lineHeight: 20,', '    fontSize: typeScale.callout.fontSize,\n    lineHeight: 22,');
  caught('a kept weight of components.tsx changed (a phrase word 500 to 600)', styleProblems,
    COMPONENTS, "    fontSize: typeScale.body.fontSize,\n    fontWeight: '500',", "    fontSize: typeScale.body.fontSize,\n    fontWeight: '600',");
  caught('components.tsx taking typeScale from another module', importProblems,
    COMPONENTS, "import { typeScale } from './theme-tokens';", "import { typeScale } from './theme';");
  let changedScale;
  try {
    changedScale = styleProblems(q, realHelper, { ...SCALE, footnote: { fontSize: 14 } });
  } catch (e) {
    changedScale = [];
  }
  check('…mutant caught: a step of the scale changed under the stylesheets (footnote 13 to 14)', changedScale.length > 0, 'no problem found, or the rule threw');
  mutantCheck('…mutant caught: Bridge borrowing the stylesheet through StakingViews again',
    () => borrowerProblems(edit('src/screens/BridgeScreen.tsx', "import { NetworkBadge, Row, exact18 } from './StakingViews';\nimport { confirmStyles as styles, confirmContent } from '../ui/confirm-styles';",
      "import { NetworkBadge, Row, exact18, stakingStyles as styles } from './StakingViews';\nimport { confirmContent } from '../ui/confirm-styles';")));
}

// ---------------------------------------------------------------------------
// 5. The tokens
// ---------------------------------------------------------------------------

console.log('check-ui-home: the shared sizes (src/theme-tokens.ts)');
{
  const mod = await import('../src/theme-tokens.ts');
  const p = tokenProblems(mod);
  check('the tokens hold exactly the type scale, line heights, spacing, layout uses, radii and opacities chosen (loaded under Node)', p.length === 0, p.join('; '));
  const c = tokenClosureProblems(appSource);
  check('…and theme-tokens.ts imports nothing, React Native included, so the checks can load it', c.length === 0, c.join('; '));
  const loader = mutantLoader({ root: APP_ROOT, tag: 'ui-home' });
  const m1 = await loader.mutate(TOKENS_REL, [['  pressed: 0.8,', '  pressed: 0.7,']]);
  check('…mutant caught: the pressed opacity changed', tokenProblems(m1).length > 0);
  const m2 = await loader.mutate(TOKENS_REL, [['  title3: { fontSize: 18, fontWeight: fontWeight.bold },', '  title3: { fontSize: 17, fontWeight: fontWeight.bold },']]);
  check('…mutant caught: a step of the type scale changed', tokenProblems(m2).length > 0);
  const m3 = await loader.mutate(TOKENS_REL, [['export const opacity = {', 'export const extra = 1;\nexport const opacity = {']]);
  check('…mutant caught: a token group added without being checked', tokenProblems(m3).length > 0);
  const text = appSource.text(TOKENS_REL);
  check('…mutant caught: the module importing React Native',
    tokenClosureProblems(appSource.withOverlay({ [TOKENS_REL]: `import { Platform } from 'react-native';\n${text}` })).length > 0);
}

// ---------------------------------------------------------------------------
// 6. The moved functions Node can load
// ---------------------------------------------------------------------------

console.log('check-ui-home: switchColors and screenStyle, loaded under Node');
{
  const { lightTheme, darkTheme } = await import('../src/theme-palette.ts');
  const { switchColors } = await import('../src/ui/switch-colors.ts');
  const { screenStyle } = await import('../src/ui/screen-style.ts');
  for (const [label, theme] of [['light', lightTheme], ['dark', darkTheme]]) {
    check(`switchColors (${label}): off track and iOS background controlBorder, on track accent, thumb switchThumb`,
      same(switchColors(theme), { trackColor: { false: theme.controlBorder, true: theme.accent }, thumbColor: theme.switchThumb, ios_backgroundColor: theme.controlBorder }),
      json(switchColors(theme)));
    check(`screenStyle (${label}): fills the screen with the background`, same(screenStyle(theme), { flex: 1, backgroundColor: theme.background }), json(screenStyle(theme)));
  }
}

// ---------------------------------------------------------------------------
// The helper on small in-memory sources
// ---------------------------------------------------------------------------

const FIXTURE = {
  'src/a.tsx': `import { Platform, StyleSheet } from 'react-native';
const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });
const base = { flex: 1 };
export const s = StyleSheet.create({
  x: { fontSize: 13, margin: -2, fontFamily: mono, borderBottomWidth: StyleSheet.hairlineWidth, fontVariant: ['tabular-nums'], flex: 1, hidden: true },
  'quoted-key': { gap: 2 },
});
export function A() {
  // a comment the text leaves out
  return null;
}
export interface I { a: string }
function inner() {
  const t = StyleSheet.create({ y: { gap: 4 } });
  return t;
}
const spread = StyleSheet.create({ z: { ...base } });
`,
  'src/b.ts': `import { s } from './a';
import { Platform as P } from 'react-native';
export { A as B } from './a';
export type { I } from './a';
export { s };
export * from './c';
`,
  'src/c.ts': 'export const C = 1;\n',
  'src/e.tsx': `import { StyleSheet } from 'react-native';
function one() { const twice = StyleSheet.create({ a: { gap: 1 } }); return twice; }
function two() { const twice = StyleSheet.create({ a: { gap: 2 } }); return twice; }
`,
};

/** The helper's checks; `report(name, ok)` receives each result, so a mutant can be run silently. */
function runHelperChecks(h, sq, report) {
  const q = sq.createSourceQuery({ files: FIXTURE });
  const attempt = (fn) => {
    try {
      return { value: fn() };
    } catch (e) {
      return { error: String(e.message) };
    }
  };
  const lit = attempt(() => h.styleSheetLiteral(q, 'src/a.tsx', 's'));
  report('styleSheetLiteral: numbers, a negative number, strings, an array, booleans, a quoted key; a top-level const replaced by its expression; another expression kept as its text',
    same(lit.value, {
      x: { fontSize: 13, margin: -2, fontFamily: { expr: "Platform.select({ ios: 'Menlo', default: 'monospace' })" }, borderBottomWidth: { expr: 'StyleSheet.hairlineWidth' }, fontVariant: ['tabular-nums'], flex: 1, hidden: true },
      'quoted-key': { gap: 2 },
    }), json(lit));
  report('styleSheetLiteral: a stylesheet declared inside a function is found', same(attempt(() => h.styleSheetLiteral(q, 'src/a.tsx', 't')).value, { y: { gap: 4 } }));
  report('styleSheetLiteral: a missing stylesheet is refused', /no stylesheet/.test(attempt(() => h.styleSheetLiteral(q, 'src/a.tsx', 'missing')).error ?? ''));
  report('styleSheetLiteral: a spread is refused (its value cannot be read exactly)', /spread/.test(attempt(() => h.styleSheetLiteral(q, 'src/a.tsx', 'spread')).error ?? ''));
  report('styleSheetLiteral: two stylesheets of one name are refused', /2 stylesheets/.test(attempt(() => h.styleSheetLiteral(q, 'src/e.tsx', 'twice')).error ?? ''));
  report('declarationText: the export keyword kept, the comment left out',
    attempt(() => h.declarationText(q, 'src/a.tsx', 'A')).value === 'export function A() { return null; }', json(attempt(() => h.declarationText(q, 'src/a.tsx', 'A'))));
  report('declarationText: a name not declared at the top level is refused', /not declared/.test(attempt(() => h.declarationText(q, 'src/a.tsx', 't')).error ?? ''));
  report('exportedNames: declarations, export clauses (renamed, type-only, an import exported again); nothing from export *',
    same(attempt(() => h.exportedNames(q, 'src/b.ts')).value, ['B', 'I', 's']) && same(attempt(() => h.exportedNames(q, 'src/a.tsx')).value, ['A', 'I', 's']),
    json([attempt(() => h.exportedNames(q, 'src/b.ts')), attempt(() => h.exportedNames(q, 'src/a.tsx'))]));
  report('exportOrigin: a re-export under another name leads to the declaration',
    same(attempt(() => h.exportOrigin(q, 'src/b.ts', 'B')).value, { rel: 'src/a.tsx', line: 8, kind: 'function' }), json(attempt(() => h.exportOrigin(q, 'src/b.ts', 'B'))));
  report('exportOrigin: an imported name exported again leads to the declaration',
    same(attempt(() => h.exportOrigin(q, 'src/b.ts', 's')).value, { rel: 'src/a.tsx', line: 4, kind: 'variable' }), json(attempt(() => h.exportOrigin(q, 'src/b.ts', 's'))));
  report('exportOrigin: a type re-export leads to the interface', same(attempt(() => h.exportOrigin(q, 'src/b.ts', 'I')).value, { rel: 'src/a.tsx', line: 12, kind: 'interface' }));
  report('exportOrigin: a name that is not exported has no origin, and export * is not followed',
    attempt(() => h.exportOrigin(q, 'src/a.tsx', 'mono')).value === null && attempt(() => h.exportOrigin(q, 'src/b.ts', 'C')).value === null);
  report('exportOrigin: the same binding by two paths has equal origins',
    same(attempt(() => h.exportOrigin(q, 'src/b.ts', 's')).value, attempt(() => h.exportOrigin(q, 'src/a.tsx', 's')).value));
  const targets = attempt(() => Object.fromEntries(h.importTargets(q, 'src/b.ts')));
  report('importTargets: a relative import resolved to its file, a package import named by its package, under the local name',
    same(targets.value, { s: 'src/a.tsx#s', P: 'react-native#Platform' }), json(targets));
}

console.log('check-ui-home: the helper moved-code.mjs on in-memory sources');
const sqModule = await import('./source-query.mjs');
runHelperChecks(realHelper, sqModule, (name, ok) => check(name, ok));

const HELPER = readFileSync(join(HERE, 'moved-code.mjs'), 'utf8');
const MUTANT_DIR = join(HERE, `.mutants-moved-code-${process.pid}`);
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
let mutantCount = 0;
async function helperMutant(from, to) {
  if (!HELPER.includes(from)) throw new Error(`mutation anchor not found in moved-code.mjs: ${from}`);
  mkdirSync(MUTANT_DIR, { recursive: true });
  mutantCount += 1;
  const file = join(MUTANT_DIR, `m${mutantCount}-moved-code.mjs`);
  writeFileSync(file, HELPER.replace(from, to));
  return import(pathToFileURL(file).href);
}

// Each mutant names the check it must break (the start of its name).
const MUTANTS = [
  ['a negative number read as positive', 'styleSheetLiteral: numbers', 'return -Number(n.operand.text);', 'return Number(n.operand.text);'],
  ['a top-level const not replaced by its expression', 'styleSheetLiteral: numbers', 'if (ts.isIdentifier(n) && consts.has(n.text) && !seen.has(n.text)) {', 'if (false) {'],
  ['a nested stylesheet not found', 'styleSheetLiteral: a stylesheet declared inside', '    ts.forEachChild(node, visit);\n  };\n  visit(sf);\n  if (found.length === 0)', '  };\n  visit(sf);\n  if (found.length === 0)'],
  ['a spread passed over silently', 'styleSheetLiteral: a spread is refused', "else throw new Error(`moved-code: a spread or method", 'else if (false) throw new Error(`moved-code: a spread or method'],
  ['two stylesheets of one name accepted', 'styleSheetLiteral: two stylesheets', 'if (found.length > 1) throw', 'if (found.length > 99) throw'],
  ['the export keyword dropped from a declaration\'s text', 'declarationText: the export keyword', 'return found.map((st) => q.normalized(st)).join', "return found.map((st) => q.normalized(st).replace(/^export /, '')).join"],
  ['a re-export not followed', 'exportOrigin: a re-export under another name', 'if (st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier)) return originOfImport(', 'if (false) return originOfImport('],
  ['an imported name exported again not followed', 'exportOrigin: an imported name exported again', "if (imp && imp.imported !== '*'", "if (false && imp && imp.imported !== '*'"],
  ['a declaration without export taken as exported', 'exportOrigin: a name that is not exported', '} else if (hasExportModifier(st) && declaredNames(st).some((d) => d.name === name)) {', '} else if (declaredNames(st).some((d) => d.name === name)) {'],
  ['export clauses left out of the exported names', 'exportedNames: declarations', 'for (const el of st.exportClause.elements) out.add(el.name.text);', 'void st;'],
  ['a relative import left unresolved', 'importTargets: a relative import', "const where = i.module.startsWith('.') ? (q.resolveModule(rel, i.module) ?? `unresolved:${i.module}`) : i.module;", 'const where = i.module;'],
];

console.log('check-ui-home: mutants of the helper');
for (const [label, expected, from, to] of MUTANTS) {
  const failing = [];
  let loadError = null;
  try {
    const lib = await helperMutant(from, to);
    runHelperChecks(lib, sqModule, (name, ok) => {
      if (!ok) failing.push(name);
    });
  } catch (e) {
    loadError = String(e && e.message);
  }
  check(`mutant caught: ${label} (by "${expected}…")`, loadError === null && failing.some((name) => name.startsWith(expected)),
    loadError !== null ? `the mutant did not run: ${loadError}` : `failing: ${json(failing)}`);
}

console.log('');
console.log(`check-ui-home: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
