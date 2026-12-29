// Entirely OFFLINE: the shared label-and-value row, network badge and
// consent switch row (app/src/ui/DetailRow.tsx, NetworkBadge.tsx,
// ConsentSwitchRow.tsx with SimulationOverride.tsx, and their looks), and
// every place of the app that draws a row, a badge or a consent switch, held
// to a record of what those places drew before the pieces existed.
//
// Before the pieces, screens drew these themselves: thirteen local row
// components (`Row` in ten files, `InfoRow` in two, `Field` in the dApp
// approval sheet; an eleventh `Row`, Portfolio's, draws an amount beside a
// value and is not one of them), seven local `NetworkBadge` functions,
// `RecoveryNetworkBadge` and three badges written inline on the approval
// sheet, and the consent switches ("Send anyway" or "Prepare it anyway" when
// the simulation failed, the identity-risk acknowledgement) written inline,
// nine in all. Nothing a user sees, hears from a screen reader or can do is
// meant to change. Node cannot render a screen, so this
// suite shows it with ui-pieces-eval.mjs, which takes from a file only the
// code a component or an element needs and draws what it renders, React
// Native replaced by stand-ins (see its header):
//
//   1. The copies. Each row component of the record (by file and name) is
//      drawn with every combination of the sample props its signature takes
//      (a label that is an English table entry and one that is not; a value,
//      a dash, a masked amount, a table sentence; no sub line, a masked one,
//      a plain one, a table sentence; mono or not; a spoken sentence or not),
//      in English and in Spanish, and each drawing (the elements, every prop,
//      the flattened styles with the type scale as loaded, the texts) must be
//      the one recorded. A row component that a screen keeps today (its
//      `Row`, now a few lines handing its sentences and its speech to
//      DetailRow) is drawn under its own name.
//   2. The badges and consent switches, place by place. Each place (a call
//      of a badge, an inline badge, an inline consent row, or the shared
//      piece that replaced it) is taken from its file as an expression of the
//      names around it (the network, `testnet`, the switch's state and its
//      setter, the theme) and drawn for every value of those names, in
//      English and in Spanish; the drawings must be the recorded ones, place
//      by place in source order.
//   3. The row places: every element that uses one of the row components, by
//      file and in source order: the component it uses, the function it sits
//      in, its attributes and spreads as source text and a hash of its
//      children, against the record.
//   4. The pieces themselves, compiled the same way, against rules of their
//      own (each option drawn, with a look made of plain objects so that the
//      drawing names the part of the look it used), each rule shown by a
//      planted mutant of the piece; mutants of the shared looks and of the
//      screens, each caught by parts 1 to 3 read for one file; the
//      evaluator's own rules, with mutants of a copy of it; and the record's
//      commands (below), each kind of difference refused without its flag,
//      refused with every other flag, and written with it.
//
// A mutant that cannot be built is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-ui-pieces.mjs
//
// The record (fixtures/ui-pieces-before.json) was taken from the tree before
// the pieces existed with
//
//   node scripts/check-ui-pieces.mjs --record
//
// which refuses a tree that has the pieces. Since then it holds the places as
// last reviewed. A change to a place is accepted by bringing the record up to
// date from the current tree:
//
//   node scripts/check-ui-pieces.mjs --update-record
//
// which prints every difference from the record, one line per place and kind
// of difference. Alone it writes the record only when the children of row
// places are all that differ. Every other kind needs a flag of its own:
//
//   --accept-attribute-changes    an attribute or spread of a row place
//   --accept-element-changes      the component a row place uses, or the
//                                 function a place sits in
//   --accept-rendering-changes    what a row component or a badge or consent
//                                 place draws
//   --accept-places-added-or-gone a place (or a row component) added or gone
//
// A place that cannot be drawn is never written. A flag that is not one of
// these is refused (exit 1) before anything is read. The suite's own checks
// of the command point it at a copy of the record through the environment
// variable CHECK_UI_PIECES_RECORD_FILE.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import { APP_ROOT, appSource } from './source-query.mjs';
import { I18N, RN, THEME, combinations, createEvaluator, draw, hashOf, hookCalls, inLanguage, named } from './ui-pieces-eval.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'ui-pieces-before.json');
const RECORD_FILE_ENV = 'CHECK_UI_PIECES_RECORD_FILE';
const DIR = join(HERE, `.mutants-ui-pieces-${process.pid}`);
process.on('exit', () => rmSync(DIR, { recursive: true, force: true }));
const json = (v) => JSON.stringify(v);
let scratch = 0;
/** A fresh evaluator over the tree `q`, compiling into a folder of its own. */
const evaluatorOf = (q) => createEvaluator(q, join(DIR, `e${(scratch += 1)}`));

// ---------------------------------------------------------------------------
// What is recorded
// ---------------------------------------------------------------------------

/** The row components, by file and name ('<file>#<name>'). */
const ROW_COPIES = [
  'src/screens/ProveOwnershipScreen.tsx#Row',
  'src/screens/SwapScreen.tsx#Row',
  'src/screens/ApprovalsScreen.tsx#Row',
  'src/screens/NftDetailScreen.tsx#Row',
  'src/screens/PasskeyScreen.tsx#Row',
  'src/screens/UpgradeAccountScreen.tsx#Row',
  'src/screens/StakingViews.tsx#Row',
  'src/screens/SessionsScreen.tsx#Row',
  'src/screens/SendScreen.tsx#Row',
  'src/screens/ColdSignScreen.tsx#Row',
  'src/screens/ColdSignViews.tsx#InfoRow',
  'src/components/RecoveryViews.tsx#InfoRow',
  'src/components/wc-approval-sheet/parts.tsx#Field',
];

/** The network badges a place may use: the local copies, the recovery screens' one and the shared piece. */
const BADGE_COMPONENTS = [
  'src/screens/SwapScreen.tsx#NetworkBadge',
  'src/screens/ApprovalsScreen.tsx#NetworkBadge',
  'src/screens/PasskeyScreen.tsx#NetworkBadge',
  'src/screens/UpgradeAccountScreen.tsx#NetworkBadge',
  'src/screens/StakingViews.tsx#NetworkBadge',
  'src/screens/SessionsScreen.tsx#NetworkBadge',
  'src/screens/SendScreen.tsx#NetworkBadge',
  'src/components/RecoveryViews.tsx#RecoveryNetworkBadge',
  'src/ui/NetworkBadge.tsx#NetworkBadge',
];

/** The shared consent pieces a place may use. */
const CONSENT_COMPONENTS = [
  'src/ui/ConsentSwitchRow.tsx#ConsentSwitchRow',
  'src/ui/SimulationOverride.tsx#SimulationOverride',
];
/** The state a consent switch shows: a switch with one of these values, in a row styled `overrideRow`, is a consent place. */
const CONSENT_VALUES = ['overrideSimulation', 'acknowledged'];

/** The shared pieces' files: a tree that has one is not recorded. */
const PIECE_FILES = ['src/ui/DetailRow.tsx', 'src/ui/NetworkBadge.tsx', 'src/ui/ConsentSwitchRow.tsx', 'src/ui/SimulationOverride.tsx'];

/** The sample props of a row component, by the name its signature gives each ('omit': not given). */
const ROW_SAMPLES = {
  label: ['Network fee', 'Unlisted label'],
  value: ['0.0021 ETH', '—', '•••• USDC', 'Will deploy with this send'],
  sub: ['omit', '≈ ••••', '≈ $3.10', 'Contract'],
  mono: ['omit', true],
  monoValue: ['omit', true],
  spoken: ['omit', 'Network fee: 0.0021 ETH'],
  spokenValue: ['omit', '0x9858…da94'],
  theme: [THEME],
};

/** The values of the names around a badge or consent place. */
const PLACE_ENV = {
  theme: [THEME],
  evmChain: [{ label: 'Sepolia', testnet: true }, { label: 'Base', testnet: false }],
  network: [{ label: 'Sepolia' }],
  testnet: [true, false],
  overrideSimulation: [false, true],
  setOverrideSimulation: [named('setOverrideSimulation')],
  acknowledged: [false, true],
  setAcknowledged: [named('setAcknowledged')],
};
const LANGUAGES = ['en', 'es'];

/** A case's label: its plain values (the theme and the setters named, not spelled out). */
const caseLabel = (c, lang) => `${Object.entries(c).map(([k, v]) => `${k}=${typeof v === 'function' ? 'fn' : v === THEME ? 'theme' : json(v)}`).join('; ')}; lang=${lang}`;

// ---------------------------------------------------------------------------
// Reading a tree
// ---------------------------------------------------------------------------

/** The names of the functions around a node, outermost first, joined by '/'. */
function withinOf(node) {
  const names = [];
  for (let p = node.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) names.unshift(p.name.getText());
    else if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
      let d = p.parent;
      while (d && ts.isCallExpression(d)) d = d.parent;
      if (d && ts.isVariableDeclaration(d) && ts.isIdentifier(d.name)) names.unshift(d.name.text);
    }
  }
  return names.join('/');
}

/** '<file>#<name>' of the component a tag names in `rel`: a top-level function of the file, or what it imports. */
function componentOf(q, rel, tagName) {
  if (!ts.isIdentifier(tagName)) return null;
  const name = tagName.text;
  for (const st of q.parse(rel).statements) {
    if (ts.isFunctionDeclaration(st) && st.name?.text === name) return `${rel}#${name}`;
  }
  const imp = q.imports(rel).find((i) => i.local === name && !i.typeOnly);
  if (!imp || !imp.module.startsWith('.')) return null;
  const target = q.resolveModule(rel, imp.module);
  return target === null ? null : `${target}#${imp.imported}`;
}

/** The attributes of an opening element: { attributes: name -> source text, spreads: [text] }. */
function attributesOf(q, opening) {
  const attributes = {};
  const spreads = [];
  for (const a of opening.attributes.properties) {
    if (ts.isJsxSpreadAttribute(a)) {
      spreads.push(q.normalized(a.expression));
      continue;
    }
    const init = a.initializer;
    const name = a.name.getText();
    if (!init) attributes[name] = 'true';
    else if (ts.isStringLiteral(init)) attributes[name] = json(init.text);
    else if (ts.isJsxExpression(init)) attributes[name] = init.expression ? `{${q.normalized(init.expression)}}` : '{}';
    else attributes[name] = q.normalized(init);
  }
  return { attributes, spreads };
}

/** The children of an element as the length and SHA-256 of their source text (white space collapsed); '' when it has none. */
function childrenOf(opening) {
  const element = opening.parent;
  if (!ts.isJsxElement(element) || element.openingElement !== opening) return '';
  const sf = opening.getSourceFile();
  const text = sf.text.slice(element.openingElement.getEnd(), element.closingElement.getStart()).replace(/\s+/g, ' ').trim();
  return text === '' ? '' : `${text.length} chars, sha256 ${createHash('sha256').update(text).digest('hex')}`;
}

const openingOf = (n) => (ts.isJsxElement(n) ? n.openingElement : n);
const isJsx = (n) => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n);
const strip = (n) => (ts.isParenthesizedExpression(n) ? strip(n.expression) : n);

/** True for an inline badge of the approval sheet: `testnet ? <View style=[styles.mainnetBadge …]> : <View …>`. */
function isInlineBadge(q, n) {
  if (!ts.isConditionalExpression(n)) return false;
  const sides = [strip(n.whenTrue), strip(n.whenFalse)];
  return sides.every((s) => isJsx(s) && openingOf(s).tagName.getText() === 'View' && /styles\.mainnetBadge\b/.test(attributesOf(q, openingOf(s)).attributes.style ?? ''));
}

/** True for an inline consent row: a View styled `styles.overrideRow` holding a Switch whose value is a consent state. */
function isInlineConsent(q, n) {
  if (!isJsx(n) || openingOf(n).tagName.getText() !== 'View') return false;
  if (attributesOf(q, openingOf(n)).attributes.style !== '{styles.overrideRow}' || !ts.isJsxElement(n)) return false;
  return n.children.some((c) => isJsx(c) && openingOf(c).tagName.getText() === 'Switch' && CONSENT_VALUES.includes(attributesOf(q, openingOf(c)).attributes.value?.slice(1, -1)));
}

/** The files read: every source file under src except the pieces' own folder (or only the files of `only`, a Set, when given). */
const placeFiles = (q, only = null) => q.scanTree('src').filter((rel) => !rel.startsWith('src/ui/') && (only === null || only.has(rel)));

/**
 * The places of a tree, file by file in source order: { rows: { rel: [place] },
 * badges: { rel: [place] }, consents: { rel: [place] } }, each place
 * { node, within, component } (component null for an inline place).
 */
function placesOf(q, only = null) {
  const out = { rows: {}, badges: {}, consents: {} };
  const add = (kind, rel, place) => {
    (out[kind][rel] ??= []).push(place);
  };
  for (const rel of placeFiles(q, only)) {
    const visit = (n) => {
      // The body of a badge or consent component (a screen's binding that
      // hands its props to the shared piece, or the pieces themselves) is
      // not a place: it is drawn through the places that use it.
      if (ts.isFunctionDeclaration(n) && n.name && [...BADGE_COMPONENTS, ...CONSENT_COMPONENTS].includes(`${rel}#${n.name.text}`)) return;
      if (isJsx(n)) {
        const opening = openingOf(n);
        const component = componentOf(q, rel, opening.tagName);
        if (component !== null && ROW_COPIES.includes(component)) add('rows', rel, { node: n, within: withinOf(n), component });
        else if (component !== null && BADGE_COMPONENTS.includes(component)) add('badges', rel, { node: n, within: withinOf(n), component });
        else if (component !== null && CONSENT_COMPONENTS.includes(component)) add('consents', rel, { node: n, within: withinOf(n), component });
        else if (isInlineConsent(q, n)) {
          add('consents', rel, { node: n, within: withinOf(n), component: null });
          return;
        }
      } else if (isInlineBadge(q, n)) {
        add('badges', rel, { node: n, within: withinOf(n), component: null });
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(q.parse(rel));
  }
  return out;
}

/** Every case of a row component (its declared props from the record or the signature), drawn: { label: hash }, and the first case's drawing. */
async function drawCopy(ev, key, props) {
  const [rel, name] = key.split('#');
  const component = await ev.component(rel, name);
  if (typeof component !== 'function') throw new Error(`${key} is not a function`);
  const choices = Object.fromEntries(props.map((p) => {
    if (!ROW_SAMPLES[p]) throw new Error(`${key} takes a prop (${p}) this suite has no samples for`);
    return [p, ROW_SAMPLES[p]];
  }));
  const cases = {};
  let sample = null;
  for (const c of combinations(choices)) {
    const given = Object.fromEntries(Object.entries(c).filter(([, v]) => v !== 'omit'));
    for (const lang of LANGUAGES) {
      const drawing = inLanguage(lang, () => draw({ $$typeof: Symbol.for('react.transitional.element'), type: component, key: null, props: given }));
      cases[caseLabel(c, lang)] = hashOf(drawing);
      sample ??= drawing;
    }
  }
  return { cases, sample };
}

/** The props a row component's signature takes (its first parameter's destructured names). */
function signatureOf(q, key) {
  const [rel, name] = key.split('#');
  const fn = q.parse(rel).statements.find((st) => ts.isFunctionDeclaration(st) && st.name?.text === name);
  if (!fn) return null;
  const param = fn.parameters[0];
  if (!param || !ts.isObjectBindingPattern(param.name)) throw new Error(`${key}'s props are not destructured in its signature`);
  return param.name.elements.map((e) => (e.propertyName ?? e.name).getText());
}

/** One badge or consent place drawn for every value of the names around it: { free, cases: { label: hash }, sample }. */
async function drawPlace(ev, rel, node) {
  const { fn, free } = await ev.expression(rel, node);
  const unknown = free.filter((n) => !PLACE_ENV[n]);
  if (unknown.length > 0) throw new Error(`it names ${unknown.join(', ')}, which this suite has no values for`);
  const cases = {};
  let sample = null;
  for (const c of combinations(Object.fromEntries(free.sort().map((n) => [n, PLACE_ENV[n]])))) {
    for (const lang of LANGUAGES) {
      const drawing = inLanguage(lang, () => draw(fn(c)));
      cases[caseLabel(c, lang)] = hashOf(drawing);
      sample ??= drawing;
    }
  }
  return { free: free.sort(), cases, sample };
}

/**
 * The record of a tree: { copies, rows, badges, consents }. `copyProps`
 * gives the props of each row component (the record's, when comparing; the
 * signature's, when recording). A place or copy that cannot be drawn is kept
 * with `problem`. `only` (a Set of files) reads the copies and places of
 * those files alone, for a mutant of one file.
 */
async function readTree(q, copyProps, only = null) {
  const ev = evaluatorOf(q);
  const out = { copies: {}, rows: {}, badges: {}, consents: {} };
  for (const key of ROW_COPIES) {
    if (only !== null && !only.has(key.split('#')[0])) continue;
    let props;
    try {
      props = copyProps(key);
    } catch (e) {
      out.copies[key] = { problem: String(e && e.message) };
      continue;
    }
    if (props === null) continue;
    try {
      out.copies[key] = { props, ...(await drawCopy(ev, key, props)) };
    } catch (e) {
      out.copies[key] = { props, problem: String(e && e.message) };
    }
  }
  const places = placesOf(q, only);
  for (const [rel, list] of Object.entries(places.rows)) {
    out.rows[rel] = list.map((p) => {
      const { attributes, spreads } = attributesOf(q, openingOf(p.node));
      return { component: p.component, within: p.within, attributes, spreads, children: childrenOf(openingOf(p.node)) };
    });
  }
  for (const kind of ['badges', 'consents']) {
    for (const [rel, list] of Object.entries(places[kind])) {
      out[kind][rel] = [];
      for (const p of list) {
        const base = { within: p.within, uses: p.component ?? '(inline)' };
        try {
          out[kind][rel].push({ ...base, ...(await drawPlace(ev, rel, p.node)) });
        } catch (e) {
          out[kind][rel].push({ ...base, problem: String(e && e.message) });
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The differences between a tree and the record
// ---------------------------------------------------------------------------

const KIND_ORDER = ['problem', 'gone', 'added', 'element', 'attributes', 'rendering', 'children'];

/** The cases of two drawings that differ, as a short list. */
function caseLines(was, is) {
  const keys = [...new Set([...Object.keys(was ?? {}), ...Object.keys(is ?? {})])];
  const differ = keys.filter((k) => was?.[k] !== is?.[k]);
  return `${differ.length} of ${keys.length} cases drawn differently, first: ${differ.slice(0, 2).map((k) => `[${k}] ${was?.[k] ?? '(no case)'} -> ${is?.[k] ?? '(no case)'}`).join(', ')}`;
}

/** Pairs two lists in order, keeping as many equal pairs as it can (each pair 1, plus 1 when `same`). */
function pairInOrder(was, is, same) {
  const n = was.length;
  const m = is.length;
  const w = (i, j) => 1 + (same(was[i], is[j]) ? 1 : 0);
  const best = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i += 1) for (let j = 1; j <= m; j += 1) best[i][j] = Math.max(best[i - 1][j], best[i][j - 1], best[i - 1][j - 1] + w(i - 1, j - 1));
  const pairs = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && best[i][j] === best[i - 1][j - 1] + w(i - 1, j - 1)) {
      pairs.push([i - 1, j - 1]);
      i -= 1;
      j -= 1;
    } else if (i > 0 && (j === 0 || best[i][j] === best[i - 1][j])) {
      pairs.push([i - 1, null]);
      i -= 1;
    } else {
      pairs.push([null, j - 1]);
      j -= 1;
    }
  }
  return pairs.reverse();
}

/** Every difference: [{ difference, line }], sorted by part, file, place and kind. */
function differencesOf(record, now) {
  const out = [];
  const push = (where, found) => {
    found.sort((x, y) => KIND_ORDER.indexOf(x[0]) - KIND_ORDER.indexOf(y[0]));
    for (const [difference, text] of found) out.push({ difference, line: `${where}: ${difference}: ${text}` });
  };
  for (const key of [...new Set([...Object.keys(record.copies), ...Object.keys(now.copies)])].sort()) {
    const a = record.copies[key];
    const b = now.copies[key];
    const found = [];
    if (b?.problem) found.push(['problem', b.problem]);
    else if (!a) found.push(['added', `props ${json(b.props)}`]);
    else if (!b) found.push(['gone', `props ${json(a.props)}`]);
    else if (json(a.cases) !== json(b.cases)) found.push(['rendering', caseLines(a.cases, b.cases)]);
    push(`row component ${key}`, found);
  }
  for (const rel of [...new Set([...Object.keys(record.rows), ...Object.keys(now.rows)])].sort()) {
    const was = record.rows[rel] ?? [];
    const is = now.rows[rel] ?? [];
    for (const [i, j] of pairInOrder(was, is, (x, y) => json(x) === json(y))) {
      const a = i === null ? null : was[i];
      const b = j === null ? null : is[j];
      const site = b ?? a;
      const where = `${rel} row place ${j === null ? `(was ${i + 1})` : j + 1} (${site.component} in ${site.within || 'the file'})`;
      const found = [];
      if (a === null) found.push(['added', `${json(b.attributes)}, spreads ${json(b.spreads)}`]);
      else if (b === null) found.push(['gone', `${json(a.attributes)}, spreads ${json(a.spreads)}`]);
      else {
        const element = ['component', 'within'].filter((f) => a[f] !== b[f]).map((f) => `${f} ${json(a[f])} -> ${json(b[f])}`);
        if (element.length > 0) found.push(['element', element.join('; ')]);
        const names = [...new Set([...Object.keys(a.attributes), ...Object.keys(b.attributes)])].sort().filter((k) => a.attributes[k] !== b.attributes[k]);
        const attrs = names.map((k) => `${k} ${a.attributes[k] ?? '(none)'} -> ${b.attributes[k] ?? '(none)'}`);
        if (json(a.spreads) !== json(b.spreads)) attrs.push(`spreads ${json(a.spreads)} -> ${json(b.spreads)}`);
        if (attrs.length > 0) found.push(['attributes', attrs.join('; ')]);
        if (a.children !== b.children) found.push(['children', `${a.children || '(none)'} -> ${b.children || '(none)'}`]);
      }
      push(where, found);
    }
  }
  for (const kind of ['badges', 'consents']) {
    const noun = kind === 'badges' ? 'badge place' : 'consent place';
    for (const rel of [...new Set([...Object.keys(record[kind]), ...Object.keys(now[kind])])].sort()) {
      const was = record[kind][rel] ?? [];
      const is = now[kind][rel] ?? [];
      for (const [i, j] of pairInOrder(was, is, (x, y) => json(x.cases) === json(y.cases))) {
        const a = i === null ? null : was[i];
        const b = j === null ? null : is[j];
        const site = b ?? a;
        const where = `${rel} ${noun} ${j === null ? `(was ${i + 1})` : j + 1} (${site.uses} in ${site.within || 'the file'})`;
        const found = [];
        if (b?.problem) found.push(['problem', b.problem]);
        else if (a === null) found.push(['added', `names ${json(b.free)}`]);
        else if (b === null) found.push(['gone', `names ${json(a.free)}`]);
        else {
          if (a.within !== b.within) found.push(['element', `within ${json(a.within)} -> ${json(b.within)}`]);
          if (json(a.cases) !== json(b.cases)) found.push(['rendering', caseLines(a.cases, b.cases)]);
        }
        push(where, found);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The record: taking it, and bringing it up to date
// ---------------------------------------------------------------------------

const RECORD_ABOUT = 'What the label-and-value rows, the network badges and the consent switches of the app drew, as check-ui-pieces.mjs reads them: each row component (by file and name) with the props its signature takes and a hash of its drawing for every combination of sample props, in English and in Spanish; each place that uses a row component (its component, the function it sits in, its attributes and spreads as source text, a hash of its children); and each badge and consent place, in source order, with the names around it and a hash of its drawing for every value of those names, in English and in Spanish. One sample drawing is kept for each, for reading. First taken from the tree before the shared pieces existed (`--record`); brought up to date with `--update-record`, which prints every difference it accepts.';
const recordText = (tree) => `${JSON.stringify({ about: RECORD_ABOUT, ...tree }, null, 1)}\n`;
const UPDATE_FLAG = '--update-record';
const RECORD_FLAG = '--record';
const ACCEPT_FLAGS = {
  attributes: '--accept-attribute-changes',
  element: '--accept-element-changes',
  rendering: '--accept-rendering-changes',
  added: '--accept-places-added-or-gone',
  gone: '--accept-places-added-or-gone',
};
const KNOWN_FLAGS = new Set([UPDATE_FLAG, ...Object.values(ACCEPT_FLAGS)]);

function updateFlags(args) {
  return { accepted: new Set(args.filter((a) => Object.values(ACCEPT_FLAGS).includes(a))), unknown: args.filter((a) => !KNOWN_FLAGS.has(a)) };
}

/**
 * Brings the record in `file` up to date from the tree `q`; returns
 * { status: 'nothing' | 'written' | 'refused', differences }. `given` is a
 * reading of the tree already made (the suite's own checks of the command
 * pass one, so that each does not read the tree again).
 */
async function updateRecord(q, file, accepted, log, given = null) {
  const record = JSON.parse(readFileSync(file, 'utf8'));
  const now = given ?? (await readTree(q, (key) => record.copies[key]?.props ?? signatureOf(q, key)));
  const differences = differencesOf(record, now);
  if (differences.length === 0) {
    log('check-ui-pieces: nothing differs from the record; nothing written.');
    return { status: 'nothing', differences };
  }
  log(`check-ui-pieces: ${differences.length} difference(s) from the record:`);
  for (const d of differences) log(`  ${d.line}`);
  const problems = differences.filter((d) => d.difference === 'problem');
  const missing = [...new Set(differences.filter((d) => ACCEPT_FLAGS[d.difference] !== undefined).map((d) => ACCEPT_FLAGS[d.difference]))].filter((f) => !accepted.has(f)).sort();
  if (problems.length > 0 || missing.length > 0) {
    if (problems.length > 0) log(`refused: ${problems.length} place(s) could not be drawn (see "problem" above); no flag accepts that.`);
    if (missing.length > 0) log(`refused: differences other than children need ${missing.join(' and ')}; nothing written.`);
    return { status: 'refused', differences };
  }
  writeFileSync(file, recordText(now));
  log(`written: ${file}`);
  return { status: 'written', differences };
}

/** The update as the command line runs it: 1 for an unknown flag or a refusal, 0 when written or nothing differs. */
async function runUpdateCommand(args, q, file, log) {
  const { accepted, unknown } = updateFlags(args);
  if (unknown.length > 0) {
    log(`check-ui-pieces: unknown flag(s) ${unknown.join(', ')}; the flags are ${[...KNOWN_FLAGS].join(', ')}. Nothing written.`);
    return 1;
  }
  const { status } = await updateRecord(q, file, accepted, log);
  return status === 'refused' ? 1 : 0;
}

if (process.argv.includes(RECORD_FLAG)) {
  const present = PIECE_FILES.filter((rel) => existsSync(join(APP_ROOT, rel)));
  if (present.length > 0) {
    console.log(`check-ui-pieces: --record reads a tree before the shared pieces, and this one has ${present.join(', ')}; use --update-record. Nothing written.`);
    process.exit(1);
  }
  const tree = await readTree(appSource, (key) => signatureOf(appSource, key));
  const problems = [...Object.entries(tree.copies).filter(([, c]) => c.problem).map(([k, c]) => `${k}: ${c.problem}`),
    ...['badges', 'consents'].flatMap((kind) => Object.entries(tree[kind]).flatMap(([rel, list]) => list.filter((p) => p.problem).map((p) => `${rel} ${p.within}: ${p.problem}`)))];
  if (problems.length > 0) {
    console.log(`check-ui-pieces: ${problems.length} place(s) could not be drawn; nothing written:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  writeFileSync(FIXTURE_FILE, recordText(tree));
  const count = (o) => Object.values(o).flat().length;
  console.log(`check-ui-pieces: recorded ${Object.keys(tree.copies).length} row components, ${count(tree.rows)} row places, ${count(tree.badges)} badge places and ${count(tree.consents)} consent places into ${FIXTURE_FILE}`);
  process.exit(0);
}

if (process.argv.includes(UPDATE_FLAG)) {
  process.exit(await runUpdateCommand(process.argv.slice(2), appSource, process.env[RECORD_FILE_ENV] || FIXTURE_FILE, (line) => console.log(line)));
}

// ---------------------------------------------------------------------------
// 1 to 3. The tree against the record
// ---------------------------------------------------------------------------

const FIXTURE_TEXT = readFileSync(FIXTURE_FILE, 'utf8');
const RECORD = JSON.parse(FIXTURE_TEXT);
const recordProps = (key) => RECORD.copies[key]?.props ?? null;

console.log('check-ui-pieces: the row components, badges and consent switches of the app against the record');
const count = (o) => Object.values(o).flat().length;
check(`the record holds ${Object.keys(RECORD.copies).length} row components, ${count(RECORD.rows)} row places, ${count(RECORD.badges)} badge places and ${count(RECORD.consents)} consent places, none that could not be drawn`,
  Object.keys(RECORD.copies).length === ROW_COPIES.length && count(RECORD.rows) > 200 && count(RECORD.badges) > 40 && count(RECORD.consents) >= 9 &&
    Object.values(RECORD.copies).every((c) => !c.problem && Object.keys(c.cases).length >= 32) &&
    ['badges', 'consents'].every((k) => Object.values(RECORD[k]).flat().every((p) => !p.problem && Object.keys(p.cases).length >= 2)),
  `${Object.keys(RECORD.copies).length}, ${count(RECORD.rows)}, ${count(RECORD.badges)}, ${count(RECORD.consents)}`);

/** The part of a record that concerns the files of `only` (a Set), or the whole record. */
function recordOf(record, only) {
  if (only === null) return record;
  const pick = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => only.has(k.split('#')[0])));
  return { copies: pick(record.copies), rows: pick(record.rows), badges: pick(record.badges), consents: pick(record.consents) };
}

/** The differences of a tree (`q`), or of the files of `only` in it, from the record, as lines; a reading that throws is one line. */
async function treeDifferences(q, record = RECORD, only = null) {
  try {
    const part = recordOf(record, only);
    return differencesOf(part, await readTree(q, (key) => part.copies[key]?.props ?? null, only)).map((d) => d.line);
  } catch (e) {
    return [`the reading threw: ${e && e.stack}`];
  }
}
const NOW = await readTree(appSource, recordProps);
const REAL = differencesOf(RECORD, NOW).map((d) => d.line);
check('every row component draws, for every sample of its props in English and in Spanish, what the record holds; every row place uses the same component with the same attributes, spreads and children; every badge and consent place draws, for every value of the names around it in both languages, what the record holds',
  REAL.length === 0, REAL.slice(0, 12).join('\n      '));

// ---------------------------------------------------------------------------
// 4. The pieces against rules of their own, and mutants
// ---------------------------------------------------------------------------

const element = (type, props) => ({ $$typeof: Symbol.for('react.transitional.element'), type, key: null, props });
const drawn = (node, lang = 'en') => json(inLanguage(lang, () => draw(node)));
/** A look made of plain objects, so that a drawing names each part of the look it used. */
const LOOK = { row: { lookRow: 1 }, divided: true, label: { lookLabel: 1 }, value: { lookValue: 1 }, monoValue: { lookMono: 1 }, sub: { lookSub: 1 } };
const BASE = { look: LOOK, theme: THEME, label: 'Network fee', value: '0.0021 ETH' };
const labelText = (props = {}) => element(RN.Text, { ...props, style: [LOOK.label, { color: THEME.textMuted }], children: 'Network fee' });
const valueText = (style = LOOK.value, props = {}) => element(RN.Text, { selectable: true, ...props, style: [style, { color: THEME.text }], children: '0.0021 ETH' });
const subText = (props = {}) => element(RN.Text, { ...props, style: [LOOK.sub, { color: THEME.textMuted }], children: '≈ $3.10' });
const rowView = (children, props = {}, style = [LOOK.row, { borderColor: THEME.border }]) => element(RN.View, { ...props, style, children });

/** The rules of DetailRow: [what it must draw, the props given, the elements it must draw, the language]. */
const ROW_RULES = [
  ['the label, then the value (selectable), in a View with the look\'s row style and a divider in the theme\'s border colour; the label muted, the value in the text colour',
    BASE, rowView([labelText(), valueText()])],
  ['…without a divider when the look has none: the row style alone',
    { ...BASE, look: { ...LOOK, divided: false } }, rowView([labelText(), valueText()], {}, LOOK.row)],
  ['…mono: the value drawn with the look\'s monoValue style instead of its value style',
    { ...BASE, mono: true }, rowView([labelText(), valueText(LOOK.monoValue)])],
  ['…a line under the value, muted, in the look\'s sub style, not selectable',
    { ...BASE, sub: '≈ $3.10' }, rowView([labelText(), valueText(), subText()])],
  ['…that line selectable with subSelectable',
    { ...BASE, sub: '≈ $3.10', subSelectable: true }, rowView([labelText(), valueText(), subText({ selectable: true })])],
  ['…no line under the value when sub is null', { ...BASE, sub: null }, rowView([labelText(), valueText()])],
  ['…nor when sub is empty', { ...BASE, sub: '' }, rowView([labelText(), valueText()])],
  ['…the speech of each part given as it is: rowSpoken on the View, labelSpoken on the label, valueSpoken on the value, subSpoken on the line under it',
    { ...BASE, sub: '≈ $3.10', rowSpoken: { accessible: true, accessibilityLabel: 'Fee: 0.0021 ETH' }, labelSpoken: { accessibilityLabel: 'Network fee' },
      valueSpoken: { importantForAccessibility: 'no', accessibilityElementsHidden: true }, subSpoken: { accessibilityLabel: '≈ (amount hidden)' } },
    rowView([labelText({ accessibilityLabel: 'Network fee' }), valueText(LOOK.value, { importantForAccessibility: 'no', accessibilityElementsHidden: true }),
      subText({ accessibilityLabel: '≈ (amount hidden)' })], { accessible: true, accessibilityLabel: 'Fee: 0.0021 ETH' })],
  ['…no text, translation or speech of its own: an English table entry is drawn as given with Spanish active',
    BASE, rowView([labelText(), valueText()]), 'es'],
];

/** The rules of NetworkBadge, for the component `badge`: [what, holds, detail]. */
function badgeRules(badge) {
  const look = { badge: { lookBadge: 1 }, text: { lookText: 1 } };
  const out = [];
  for (const lang of LANGUAGES) {
    const sentence = (key, label) => inLanguage(lang, () => I18N.t(key, { label }));
    const testnet = element(RN.View, { style: [look.badge, { backgroundColor: THEME.testnetFill, borderColor: THEME.testnetFill }],
      children: element(RN.Text, { style: [look.text, { color: THEME.onTestnetFill }], children: sentence('send.badge.testnet', 'Sepolia') }) });
    const mainnet = element(RN.View, { style: [look.badge, { backgroundColor: THEME.dangerSurface, borderColor: THEME.danger }],
      children: element(RN.Text, { style: [look.text, { color: THEME.onDangerSurface }], children: sentence('send.badge.mainnet', 'Base') }) });
    const a = drawn(element(badge, { look, label: 'Sepolia', testnet: true, theme: THEME }), lang);
    const b = drawn(element(badge, { look, label: 'Base', testnet: false, theme: THEME }), lang);
    out.push([`on a test network (${lang}): the look's box on the test-network fill, its text in the colour on that fill, the sentence send.badge.testnet with the network's name`, a === drawn(testnet), a]);
    out.push([`on a main network (${lang}): the look's box on the danger surface with a danger border, its text in the colour for text on that surface (onDangerSurface), the sentence send.badge.mainnet with the network's name`, b === drawn(mainnet), b]);
  }
  hookCalls.useI18n = 0;
  draw(element(badge, { look, label: 'Sepolia', testnet: true, theme: THEME }));
  out.push(['it calls useI18n, so a change of language draws it again at once', hookCalls.useI18n === 1, `${hookCalls.useI18n} calls`]);
  return out;
}

const rowRules = (row) => ROW_RULES.map(([what, props, want, lang = 'en']) => {
  const got = drawn(element(row, props), lang);
  return [what, got === drawn(want, lang), got];
});

/** A piece compiled from the tree with `rel` replaced by its text with `from` replaced by `to`; { error } when the anchor is missing. */
async function mutantPiece(rel, name, from, to) {
  const text = appSource.text(rel);
  if (!text.includes(from)) return { error: `the mutant could not be built: mutation anchor not found in ${rel}: ${from}` };
  return { piece: await evaluatorOf(appSource.withOverlay({ [rel]: text.replace(from, to) })).component(rel, name) };
}

console.log('');
console.log('check-ui-pieces: the shared label-and-value row (src/ui/DetailRow.tsx)');
const PIECES_EV = evaluatorOf(appSource);
const DETAIL_ROW = await PIECES_EV.component('src/ui/DetailRow.tsx', 'DetailRow');
for (const [what, holds, got] of rowRules(DETAIL_ROW)) check(what, holds, got);
const ROW_MUTANTS = [
  ['the divider drawn whatever the look says', 'style={look.divided ? [look.row, { borderColor: theme.border }] : look.row}', 'style={[look.row, { borderColor: theme.border }]}'],
  ['the divider never drawn', 'style={look.divided ? [look.row, { borderColor: theme.border }] : look.row}', 'style={look.row}'],
  ['mono ignored', 'mono ? look.monoValue : look.value', 'look.value'],
  ['the line under the value drawn when sub is empty', '{sub ? (', '{sub !== null ? ('],
  ['subSelectable ignored', '{...(subSelectable ? { selectable: true } : {})} ', ''],
  ['rowSpoken not given to the View', '<View {...rowSpoken} ', '<View '],
  ['labelSpoken not given to the label', '<Text {...labelSpoken} ', '<Text '],
  ['valueSpoken not given to the value', '<Text selectable {...valueSpoken} ', '<Text selectable '],
  ['subSpoken not given to the line under the value', '{...subSpoken} ', ''],
  ['the value not selectable', '<Text selectable {...valueSpoken}', '<Text {...valueSpoken}'],
  ['the label in the text colour', '[look.label, { color: theme.textMuted }]', '[look.label, { color: theme.text }]'],
  ['the value in the muted colour', '[mono ? look.monoValue : look.value, { color: theme.text }]', '[mono ? look.monoValue : look.value, { color: theme.textMuted }]'],
  ['the line under the value in the value\'s style', '[look.sub, { color: theme.textMuted }]', '[look.value, { color: theme.textMuted }]'],
  ['a text of its own added to the label', '{label}', "{label + ':'}"],
];
for (const [what, from, to] of ROW_MUTANTS) {
  const m = await mutantPiece('src/ui/DetailRow.tsx', 'DetailRow', from, to);
  if (m.error) check(`…mutant caught: ${what}`, false, m.error);
  else check(`…mutant caught: ${what}`, rowRules(m.piece).some(([, holds]) => !holds));
}

console.log('');
console.log('check-ui-pieces: the shared network badge (src/ui/NetworkBadge.tsx)');
const NETWORK_BADGE = await PIECES_EV.component('src/ui/NetworkBadge.tsx', 'NetworkBadge');
check('the two sentences differ between English and Spanish (so the language checks below can fail)',
  inLanguage('en', () => I18N.t('send.badge.testnet', { label: 'Sepolia' })) !== inLanguage('es', () => I18N.t('send.badge.testnet', { label: 'Sepolia' })) &&
    inLanguage('en', () => I18N.t('send.badge.mainnet', { label: 'Base' })) !== inLanguage('es', () => I18N.t('send.badge.mainnet', { label: 'Base' })));
for (const [what, holds, got] of badgeRules(NETWORK_BADGE)) check(what, holds, got);
const BADGE_MUTANTS = [
  ['the two sentences swapped', "t('send.badge.testnet', { label })", "t('send.badge.mainnet', { label })"],
  ['the test-network fill as the border of the box only', '{ backgroundColor: theme.testnetFill, borderColor: theme.testnetFill }', '{ backgroundColor: theme.card, borderColor: theme.testnetFill }'],
  ['the main network\'s border in the border colour', '{ backgroundColor: theme.dangerSurface, borderColor: theme.danger }', '{ backgroundColor: theme.dangerSurface, borderColor: theme.border }'],
  ['the main network\'s text in the danger colour instead of the token for text on the danger surface', '{ color: theme.onDangerSurface }', '{ color: theme.danger }'],
  ['the main network\'s text in a literal colour instead of the token', '{ color: theme.onDangerSurface }', "{ color: '#ef5350' }"],
  ['the look\'s text style left out', '<Text style={[look.text, { color: theme.onTestnetFill }]}>', '<Text style={[{ color: theme.onTestnetFill }]}>'],
  ['the network\'s name not passed to the sentence', "t('send.badge.mainnet', { label })", "t('send.badge.mainnet', { label: 'Ethereum' })"],
  ['useI18n not called', '  useI18n();\n', ''],
];
for (const [what, from, to] of BADGE_MUTANTS) {
  const m = await mutantPiece('src/ui/NetworkBadge.tsx', 'NetworkBadge', from, to);
  if (m.error) check(`…mutant caught: ${what}`, false, m.error);
  else check(`…mutant caught: ${what}`, badgeRules(m.piece).some(([, holds]) => !holds));
}

console.log('');
console.log('check-ui-pieces: the shared consent switch row (src/ui/ConsentSwitchRow.tsx) and the simulation override (src/ui/SimulationOverride.tsx)');
const { switchColors } = await import(pathToFileURL(join(APP_ROOT, 'src/ui/switch-colors.ts')).href);
const CONSENT_LOOK = { row: { lookRow: 1 }, text: { lookText: 1 } };
const CHANGE = named('setConsent');

/** The rules of ConsentSwitchRow, for the component `row`: [what, holds, detail]. */
function consentRules(row) {
  const out = [];
  for (const lang of LANGUAGES) {
    for (const value of [false, true]) {
      const props = { look: CONSENT_LOOK, theme: THEME, value, onValueChange: CHANGE, accessibilityLabel: 'Spoken name', textKey: 'coldSign.anyway' };
      const sentence = inLanguage(lang, () => I18N.t('coldSign.anyway'));
      const want = element(RN.View, { style: CONSENT_LOOK.row, accessible: true, accessibilityRole: 'switch', accessibilityState: { checked: value },
        accessibilityLabel: sentence, accessibilityActions: [{ name: 'activate' }], onAccessibilityAction: () => undefined, children: [
        element(RN.Switch, { ...switchColors(THEME), importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true, value, onValueChange: CHANGE }),
        element(RN.Text, { style: [CONSENT_LOOK.text, { color: THEME.text }], children: sentence })] });
      const got = drawn(element(row, props), lang);
      out.push([`(${lang}, switch ${value ? 'on' : 'off'}) one element for a screen reader: a View with the look's row style, role switch, the state as given, the visible sentence as its name (the accessibilityLabel prop not spoken) and the activate action; in it the switch in the app's switch colours, hidden from a screen reader, with the state and the handler as given, then the sentence of textKey in the text colour`, got === drawn(want, lang), got]);
      // What a screen reader's activation does: the handler once, with the
      // opposite of the state, and nothing for any other action. The calls
      // are counted after the other action by itself: looked at only after
      // both, a row that answered the other action and not activate would
      // show the same one call.
      const calls = [];
      let afterOther = -1;
      const tree = inLanguage(lang, () => row({ ...props, onValueChange: (v) => calls.push(v) }));
      const act = tree?.props?.onAccessibilityAction;
      if (typeof act === 'function') {
        act({ nativeEvent: { actionName: 'longpress' } });
        afterOther = calls.length;
        act({ nativeEvent: { actionName: 'activate' } });
      }
      out.push([`(${lang}, switch ${value ? 'on' : 'off'}) a screen reader's activate calls the handler once with ${!value}, and another action calls nothing`,
        afterOther === 0 && calls.length === 1 && calls[0] === !value, json({ afterOther, calls })]);
    }
  }
  const spoken = drawn(element(row, { look: CONSENT_LOOK, theme: THEME, value: false, onValueChange: CHANGE, accessibilityLabel: 'Spoken name', textKey: 'coldSign.anyway', textSpoken: { importantForAccessibility: 'no' } }));
  const wantSpoken = drawn(element(RN.View, { style: CONSENT_LOOK.row, accessible: true, accessibilityRole: 'switch', accessibilityState: { checked: false },
    accessibilityLabel: I18N.t('coldSign.anyway'), accessibilityActions: [{ name: 'activate' }], onAccessibilityAction: () => undefined, children: [
    element(RN.Switch, { ...switchColors(THEME), importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true, value: false, onValueChange: CHANGE }),
    element(RN.Text, { importantForAccessibility: 'no', style: [CONSENT_LOOK.text, { color: THEME.text }], children: I18N.t('coldSign.anyway') })] }));
  out.push(['textSpoken given to the sentence as it is', spoken === wantSpoken, spoken]);
  hookCalls.useI18n = 0;
  draw(element(row, { look: CONSENT_LOOK, theme: THEME, value: false, onValueChange: CHANGE, accessibilityLabel: 'Spoken name', textKey: 'coldSign.anyway' }));
  out.push(['it calls useI18n, so a change of language draws it again at once', hookCalls.useI18n === 1, `${hookCalls.useI18n} calls`]);
  return out;
}

/** The rules of SimulationOverride, for the component `override` and the real ConsentSwitchRow: [what, holds, detail]. */
function overrideRules(override, row) {
  const out = [];
  for (const lang of LANGUAGES) {
    for (const value of [false, true]) {
      const props = { look: CONSENT_LOOK, theme: THEME, value, onValueChange: CHANGE, accessibilityLabel: 'Spoken name' };
      const got = drawn(element(override, props), lang);
      out.push([`(${lang}, switch ${value ? 'on' : 'off'}) it draws the consent row with the sentence send.anyway and the look, state and handler given (the row is named by that sentence)`,
        got === drawn(element(row, { ...props, textKey: 'send.anyway' }), lang), got]);
    }
  }
  return out;
}

const CONSENT_ROW = await PIECES_EV.component('src/ui/ConsentSwitchRow.tsx', 'ConsentSwitchRow');
const SIMULATION_OVERRIDE = await PIECES_EV.component('src/ui/SimulationOverride.tsx', 'SimulationOverride');
check('the sentence of the rules below differs between English and Spanish (so the language checks can fail)',
  inLanguage('en', () => I18N.t('coldSign.anyway')) !== inLanguage('es', () => I18N.t('coldSign.anyway')) &&
    inLanguage('en', () => I18N.t('send.anyway')) !== inLanguage('es', () => I18N.t('send.anyway')));
for (const [what, holds, got] of consentRules(CONSENT_ROW)) check(`ConsentSwitchRow: ${what}`, holds, got);
const CONSENT_MUTANTS = [
  ['the switch without the app\'s switch colours', '<Switch {...switchColors(theme)}\n', '<Switch\n'],
  ['the row\'s name dropped (the label left off the row)', '      accessibilityLabel={sentence}\n', ''],
  ['the row named by the accessibilityLabel prop instead of its sentence', 'accessibilityLabel={sentence}', 'accessibilityLabel={textKey}'],
  ['the row not one element for a screen reader', '      accessible\n', ''],
  ['the row without the switch role', 'accessibilityRole="switch"', 'accessibilityRole="none"'],
  ['the row\'s state not given', 'accessibilityState={{ checked: value }}', 'accessibilityState={{ checked: false }}'],
  ['the inner switch not hidden from a screen reader', '        importantForAccessibility="no-hide-descendants"\n        accessibilityElementsHidden\n', ''],
  ['activate sets the same state instead of the opposite', 'onValueChange(!value);', 'onValueChange(value);'],
  ['activate does nothing', "if (event.nativeEvent.actionName === 'activate') onValueChange(!value);", 'void event;'],
  ['any action flips the switch, not only activate', "if (event.nativeEvent.actionName === 'activate') onValueChange(!value);", 'onValueChange(!value);'],
  ['another action flips the switch and activate does not', "event.nativeEvent.actionName === 'activate'", "event.nativeEvent.actionName === 'longpress'"],
  ['the switch drawn off whatever the state', '        value={value}\n', '        value={false}\n'],
  ['the handler not given to the switch', '        onValueChange={onValueChange}\n', ''],
  ['the sentence in the muted colour', '[look.text, { color: theme.text }]', '[look.text, { color: theme.textMuted }]'],
  ['the look\'s row style left out', '      style={look.row}\n', ''],
  ['the sentence of another entry', 'const sentence = t(textKey);', "const sentence = t('send.anyway');"],
  ['the sentence not translated', 'const sentence = t(textKey);', 'const sentence = textKey;'],
  ['textSpoken not given to the sentence', '<Text {...textSpoken} ', '<Text '],
  ['useI18n not called', '  useI18n();\n', ''],
];
for (const [what, from, to] of CONSENT_MUTANTS) {
  const m = await mutantPiece('src/ui/ConsentSwitchRow.tsx', 'ConsentSwitchRow', from, to);
  if (m.error) check(`…mutant caught: ${what}`, false, m.error);
  else check(`…mutant caught: ${what}`, consentRules(m.piece).some(([, holds]) => !holds));
}
for (const [what, holds, got] of overrideRules(SIMULATION_OVERRIDE, CONSENT_ROW)) check(`SimulationOverride: ${what}`, holds, got);
const OVERRIDE_MUTANTS = [
  ['the sentence of the off-line signing screen instead', 'textKey="send.anyway"', 'textKey="coldSign.anyway"'],
  ['the handler not passed on', '      onValueChange={onValueChange}\n', '      onValueChange={() => undefined}\n'],
  ['the state not passed on', '      value={value}\n', '      value={false}\n'],
  ['the look not passed on', '      look={look}\n', '      look={{ row: null, text: null }}\n'],
];
for (const [what, from, to] of OVERRIDE_MUTANTS) {
  const m = await mutantPiece('src/ui/SimulationOverride.tsx', 'SimulationOverride', from, to);
  if (m.error) check(`…mutant caught: ${what}`, false, m.error);
  else check(`…mutant caught: ${what}`, overrideRules(m.piece, CONSENT_ROW).some(([, holds]) => !holds));
}

// The looks and the screens: a mutant of one file, read for the copies and
// places of the file named (the look's file is compiled from the mutant).
async function siteMutant(what, rel, from, to, readFile = rel) {
  const text = appSource.text(rel);
  if (!text.includes(from)) {
    check(`…mutant caught: ${what}`, false, `the mutant could not be built: mutation anchor not found in ${rel}: ${from}`);
    return;
  }
  const lines = await treeDifferences(appSource.withOverlay({ [rel]: text.replace(from, to) }), RECORD, new Set([readFile]));
  const threw = lines.find((l) => l.startsWith('the reading threw'));
  check(`…mutant caught: ${what}`, lines.length > 0 && !threw, threw ?? 'the mutant was built and drew what the record holds');
}

console.log('');
console.log('check-ui-pieces: mutants of the shared looks and of the screens, each caught against the record');
const ROW_LOOKS = 'src/ui/detail-row-looks.ts';
const BADGE_LOOKS = 'src/ui/network-badge-looks.ts';
await siteMutant('the strong row look 11 points under the row instead of 10 (seen on Swap)', ROW_LOOKS,
  'strongRow: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 10,', 'strongRow: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 11,', 'src/screens/SwapScreen.tsx');
await siteMutant('the plain row look\'s line under the value at a line height of 18 (seen on Passkey)', ROW_LOOKS,
  'plainSub: { fontSize: typeScale.caption.fontSize, lineHeight: 17 }', 'plainSub: { fontSize: typeScale.caption.fontSize, lineHeight: 18 }', 'src/screens/PasskeyScreen.tsx');
await siteMutant('the monospaced value at the caption step (seen on Prove ownership, whose own look uses it)', ROW_LOOKS,
  'monoValue: { fontFamily: mono, fontSize: typeScale.footnote.fontSize }', 'monoValue: { fontFamily: mono, fontSize: typeScale.caption.fontSize }', 'src/screens/ProveOwnershipScreen.tsx');
await siteMutant('the banner badge with a border 1 point wide (seen on Send)', BADGE_LOOKS,
  'bannerBadge: { borderRadius: 12, borderWidth: 1.5,', 'bannerBadge: { borderRadius: 12, borderWidth: 1,', 'src/screens/SendScreen.tsx');
await siteMutant('the compact badge\'s text not centred (seen on Upgrade account)', BADGE_LOOKS,
  "compactText: { fontSize: typeScale.footnote.fontSize, fontWeight: '700', textAlign: 'center' }", "compactText: { fontSize: typeScale.footnote.fontSize, fontWeight: '700' }", 'src/screens/UpgradeAccountScreen.tsx');
await siteMutant('Swap\'s rows given the plain look', 'src/screens/SwapScreen.tsx', 'look={detailRowLooks.strong}', 'look={detailRowLooks.plain}');
await siteMutant('Approvals\' own row look with the value style as its label', 'src/screens/ApprovalsScreen.tsx', '  label: styles.rowLabel,\n', '  label: styles.rowValue,\n');
await siteMutant('Send\'s dash no longer spoken "not available"', 'src/screens/SendScreen.tsx', "{ accessibilityLabel: localize('not available') }", '{}');
await siteMutant('a row place changed: Send\'s first "To" row no longer monospaced', 'src/screens/SendScreen.tsx', '<Row label="To" value={quote.to} mono theme={theme} />', '<Row label="To" value={quote.to} theme={theme} />');
await siteMutant('a badge place changed: Passkey\'s first badge given the banner look', 'src/screens/PasskeyScreen.tsx', 'look={networkBadgeLooks.compact}', 'look={networkBadgeLooks.banner}');
await siteMutant('the recovery screens\' badge given the banner look (seen on Guardians)', 'src/components/RecoveryViews.tsx', 'look={networkBadgeLooks.compact}', 'look={networkBadgeLooks.banner}',
  'src/screens/GuardiansScreen.tsx');
await siteMutant('the approval sheet\'s main-network badge naming the chain instead of "Ethereum"', 'src/components/wc-approval-sheet/TransactionBody.tsx',
  "label={evmChain.testnet ? evmChain.label : 'Ethereum'}", 'label={evmChain.label}');
await siteMutant('the approval sheet\'s Field no longer one stop', 'src/components/wc-approval-sheet/parts.tsx',
  'rowSpoken={{ accessible: true, accessibilityLabel: spokenRowLabel(shownLabel, value) }}', '');
await siteMutant('Sessions\' line under the value no longer selectable', 'src/screens/SessionsScreen.tsx', '      subSelectable\n', '');
await siteMutant('Upgrade account\'s label no longer translated (seen in Spanish)', 'src/screens/UpgradeAccountScreen.tsx', 'label={localize(label)}', 'label={label}');
await siteMutant('a Staking row with a spoken sentence no longer one element', 'src/screens/StakingViews.tsx',
  'rowSpoken={spoken !== undefined ? { accessible: true, accessibilityLabel: spoken } : undefined}', '');
await siteMutant('Cold sign\'s rows given a divider', 'src/screens/ColdSignScreen.tsx', '  divided: false,\n', '  divided: true,\n');
await siteMutant('Cold sign\'s account card rows without the line under the value', 'src/screens/ColdSignViews.tsx', ' mono={monoValue} sub={sub} />', ' mono={monoValue} />');
await siteMutant('the NFT detail rows\' label no longer spoken in its own case', 'src/screens/NftDetailScreen.tsx', '      labelSpoken={{ accessibilityLabel: label }}\n', '');
const CONSENT_LOOKS = 'src/ui/consent-switch-looks.ts';
await siteMutant('the shared consent look 12 points between the switch and the sentence (seen on Send)', CONSENT_LOOKS,
  "standardRow: { flexDirection: 'row', alignItems: 'center', gap: 10 }", "standardRow: { flexDirection: 'row', alignItems: 'center', gap: 12 }", 'src/screens/SendScreen.tsx');
await siteMutant('Send\'s override switch handed a handler that does not change the state', 'src/screens/SendScreen.tsx',
  '              onValueChange={setOverrideSimulation}\n', '              onValueChange={() => undefined}\n');
await siteMutant('Swap\'s override switch drawn on while the state is off', 'src/screens/SwapScreen.tsx', '  value={overrideSimulation}\n', '  value={!overrideSimulation}\n');
await siteMutant('Approvals\' consent row given the shared look (10 points apart instead of 8)', 'src/screens/ApprovalsScreen.tsx',
  'const CONSENT_LOOK: ConsentSwitchRowLook = { row: styles.overrideRow, text: styles.overrideLabel };', 'const CONSENT_LOOK: ConsentSwitchRowLook = { row: styles.simulationBlock, text: styles.overrideLabel };');
await siteMutant('Cold sign\'s consent sentence no longer hidden from screen readers', 'src/screens/ColdSignScreen.tsx', "              textSpoken={{ importantForAccessibility: 'no' }}\n", '');
await siteMutant('the approval sheet\'s identity-risk row showing the simulation sentence', 'src/components/wc-approval-sheet/frame.tsx', 'textKey="wc.identity.approveAnyway"', 'textKey="send.anyway"');

// The gates the consent rows stand before. The rows only expose the state a
// screen holds; what the state gates is written in the screens. Each state
// starts off, and each gate holds its action back while the state is off,
// as written below, the number of times given. A change of a state's start
// or of a gate is a change of what the row consents to, so it is held here.
console.log('');
console.log('check-ui-pieces: the gates behind the consent rows (each state starts off; each gate as written)');
const CONSENT_GATES = [
  ['src/screens/SendScreen.tsx', [
    ['const [overrideSimulation, setOverrideSimulation] = useState(false);', 1],
    ['const blocked = (simulationFailed || quote.returnedFalse) && !overrideSimulation;', 1],
    ['const blocked = simulationFailed && !overrideSimulation;', 1],
    ['const sendBlocked = simulationFailed && !overrideSimulation;', 1]]],
  ['src/screens/swap/useSwapFlow.ts', [
    ['const [overrideSimulation, setOverrideSimulation] = useState(false);', 1]]],
  ['src/screens/SwapScreen.tsx', [
    ['const blocked = simulationFailed && !overrideSimulation;', 2]]],
  ['src/screens/ApprovalsScreen.tsx', [
    ['const [overrideSimulation, setOverrideSimulation] = useState(false);', 1],
    ['const blocked = (simulationFailed || revoke.returnedFalse) && !overrideSimulation;', 1]]],
  ['src/screens/coldSign/useColdSignFlow.ts', [
    ['const [overrideSimulation, setOverrideSimulation] = useState(false);', 1]]],
  ['src/screens/ColdSignScreen.tsx', [
    ['disabled={simulationFailed && !overrideSimulation}', 1]]],
  // The approval sheet: its states and the identity gate in the sheet, the
  // regular-account transaction's gate in its body, and the rule that decides
  // whether a quoted request may be approved in src/wallet/wc-approval.ts.
  ['src/components/WcApprovalSheet.tsx', [
    ['const [overrideSimulation, setOverrideSimulation] = useState(false);', 1],
    ['const [identityAck, setIdentityAck] = useState(false);', 1],
    ['const identityLocked = !identityApprovalAllowed(item.identity, identityAck);', 1],
    ['<IdentityBanner identity={item.identity} acknowledged={identityAck} setAcknowledged={setIdentityAck} theme={theme} />', 1]]],
  ['src/components/wc-approval-sheet/TransactionBody.tsx', [
    ['const approveBlocked = !quoteReady || (simulationFailed && !overrideSimulation);', 1]]],
  ['src/wallet/wc-approval.ts', [
    ['return txQuote.quote.simulation.ok || overrideSimulation;', 1]]],
];
const timesIn = (text, part) => text.split(part).length - 1;
/** The gates of CONSENT_GATES that a tree (read through `text(rel)`) does not hold as written: [] when all hold. */
const gateProblems = (text) => CONSENT_GATES.flatMap(([rel, gates]) =>
  gates.filter(([part, n]) => timesIn(text(rel), part) !== n).map(([part, n]) => `${rel}: ${timesIn(text(rel), part)} of ${n} × ${part}`));
check('every consent state starts off, and every gate behind a consent row is written as it was (Send, Swap, Approvals, Cold sign, the approval sheet)',
  gateProblems((rel) => appSource.text(rel)).length === 0, JSON.stringify(gateProblems((rel) => appSource.text(rel))));
// A mutant per file: the state started on, and a gate inverted.
const GATE_MUTANTS = [
  ['Send\'s consent state started on', 'src/screens/SendScreen.tsx', 'const [overrideSimulation, setOverrideSimulation] = useState(false);', 'const [overrideSimulation, setOverrideSimulation] = useState(true);'],
  ['Send\'s gate inverted (the send held back while the switch is on)', 'src/screens/SendScreen.tsx', 'const sendBlocked = simulationFailed && !overrideSimulation;', 'const sendBlocked = simulationFailed && overrideSimulation;'],
  ['Swap\'s consent state started on', 'src/screens/swap/useSwapFlow.ts', 'const [overrideSimulation, setOverrideSimulation] = useState(false);', 'const [overrideSimulation, setOverrideSimulation] = useState(true);'],
  ['Swap\'s gate inverted', 'src/screens/SwapScreen.tsx', 'const blocked = simulationFailed && !overrideSimulation;', 'const blocked = simulationFailed && overrideSimulation;'],
  ['Approvals\' consent state started on', 'src/screens/ApprovalsScreen.tsx', 'const [overrideSimulation, setOverrideSimulation] = useState(false);', 'const [overrideSimulation, setOverrideSimulation] = useState(true);'],
  ['Approvals\' gate inverted', 'src/screens/ApprovalsScreen.tsx', '&& !overrideSimulation;', '&& overrideSimulation;'],
  ['Cold sign\'s consent state started on', 'src/screens/coldSign/useColdSignFlow.ts', 'const [overrideSimulation, setOverrideSimulation] = useState(false);', 'const [overrideSimulation, setOverrideSimulation] = useState(true);'],
  ['Cold sign\'s gate inverted', 'src/screens/ColdSignScreen.tsx', 'disabled={simulationFailed && !overrideSimulation}', 'disabled={simulationFailed && overrideSimulation}'],
  ['the approval sheet\'s "Send anyway" state started on', 'src/components/WcApprovalSheet.tsx', 'const [overrideSimulation, setOverrideSimulation] = useState(false);', 'const [overrideSimulation, setOverrideSimulation] = useState(true);'],
  ['the approval sheet\'s "Send anyway" gate inverted', 'src/components/wc-approval-sheet/TransactionBody.tsx', '(simulationFailed && !overrideSimulation)', '(simulationFailed && overrideSimulation)'],
  ['the approval sheet\'s identity acknowledgement started on', 'src/components/WcApprovalSheet.tsx', 'const [identityAck, setIdentityAck] = useState(false);', 'const [identityAck, setIdentityAck] = useState(true);'],
  ['the approval sheet\'s identity gate inverted', 'src/components/WcApprovalSheet.tsx', 'const identityLocked = !identityApprovalAllowed(item.identity, identityAck);', 'const identityLocked = identityApprovalAllowed(item.identity, identityAck);'],
];
for (const [what, rel, from, to] of GATE_MUTANTS) {
  const text = appSource.text(rel);
  if (!text.includes(from)) {
    check(`…mutant caught: ${what}`, false, `the mutant could not be built: mutation anchor not found in ${rel}: ${from}`);
    continue;
  }
  const mutated = text.replace(from, to);
  check(`…mutant caught: ${what}`, gateProblems((r) => (r === rel ? mutated : appSource.text(r))).length > 0);
}
// SimulationOverride, the sixth file, holds no state: it passes the screen's
// state and handler to the row (OVERRIDE_MUTANTS above: the state and the
// handler not passed on are caught).

// ---------------------------------------------------------------------------
// The evaluator's own rules (ui-pieces-eval.mjs), with mutants of a copy of it
// ---------------------------------------------------------------------------

/** The evaluator's rules, for a loaded copy `m` of it: [what, holds, detail]. */
function evaluatorRules(m) {
  const el = (type, props) => ({ $$typeof: Symbol.for('react.transitional.element'), type, key: null, props });
  const out = [];
  const flat = m.flattenStyle([{ b: 2, a: 1 }, [null, { b: 3 }], false, { c: undefined }, '']);
  out.push(['flattenStyle: arrays in order, the later key winning, null, false, empty and undefined left out, keys sorted', json(flat) === json({ a: 1, b: 3 }) && Object.keys(flat).join() === 'a,b', `${json(flat)}, keys ${Object.keys(flat)}`]);
  const tree = m.draw(el(m.RN.View, { style: [{ x: 1 }, { y: 2 }], contentContainerStyle: [{ z: 1 }], accessible: true, onPress: m.named('go'), hidden: undefined,
    children: [el(m.RN.Text, { children: 'a' }), null, false, 'b', el(m.RN.Text, { children: ['c', null] })] }));
  const want = [{ el: 'View', props: { accessible: true, contentContainerStyle: { z: 1 }, onPress: 'fn:go', style: { x: 1, y: 2 } },
    children: [{ el: 'Text', props: {}, children: ['a'] }, 'b', { el: 'Text', props: {}, children: ['c'] }] }];
  out.push(['draw: a stand-in with its props sorted, styles flattened, a named function by its name, undefined left out, and its children in order without null and false', json(tree) === json(want) && Object.keys(tree[0].props).join() === 'accessible,contentContainerStyle,onPress,style', `${json(tree)}, keys ${Object.keys(tree[0]?.props ?? {})}`]);
  const Inner = ({ word }) => el(m.RN.Text, { children: word });
  const viaComponent = m.draw(el(Inner, { word: 'hi' }));
  out.push(['draw: a component of the app is called with its props, as React would', json(viaComponent) === json([{ el: 'Text', props: {}, children: ['hi'] }]), json(viaComponent)]);
  const es = m.inLanguage('es', () => m.I18N.localize('Network fee'));
  const en = m.I18N.localize('Network fee');
  out.push(['inLanguage: the string table in the language given while the function runs, English again after', es !== en && m.I18N.activeLanguage() === 'en', `${es} / ${en}`]);
  out.push(['combinations: every combination, in a fixed order', json(m.combinations({ a: [1, 2], b: ['x', 'y'] })) === json([{ a: 1, b: 'x' }, { a: 1, b: 'y' }, { a: 2, b: 'x' }, { a: 2, b: 'y' }]), json(m.combinations({ a: [1, 2], b: ['x', 'y'] }))]);
  out.push(['hashOf: the same drawing the same hash, another drawing another', m.hashOf(want) === m.hashOf(JSON.parse(json(want))) && m.hashOf(want) !== m.hashOf(viaComponent), '']);
  return out;
}

console.log('');
console.log('check-ui-pieces: the evaluator (ui-pieces-eval.mjs)');
const EVAL_MODULE = await import('./ui-pieces-eval.mjs');
for (const [what, holds, got] of evaluatorRules(EVAL_MODULE)) check(what, holds, got);
const EVAL_LOADER = mutantLoader({ root: HERE, tag: 'ui-pieces-eval' });
const EVAL_MUTANTS = [
  ['flattenStyle not following a nested array', '    if (Array.isArray(s)) {\n      for (const x of s) add(x);\n      return;\n    }\n', '    if (Array.isArray(s)) {\n      Object.assign(out, ...s.filter((x) => x && !Array.isArray(x)));\n      return;\n    }\n'],
  ['flattenStyle keeping an undefined value', '      if (v === undefined) delete out[k];\n      else out[k] = v;\n', '      out[k] = v;\n'],
  ['draw keeping a prop whose value is undefined', "      if (k === 'children' || v === undefined) continue;", "      if (k === 'children') continue;"],
  ['draw not flattening a style prop named …Style', 'const STYLE_PROPS = /^(style|[A-Za-z]+Style)$/;', 'const STYLE_PROPS = /^style$/;'],
  ['draw not calling a component of the app', '  if (typeof type === \'function\') return draw(type(props));', '  if (typeof type === \'function\') return [];'],
  ['inLanguage not setting the language', '  I18N.setActiveLanguage(lang);\n  try {', '  try {'],
  ['combinations dropping the last value of each name', 'values.map((v) => ({ ...c, [name]: v }))', 'values.slice(0, -1).map((v) => ({ ...c, [name]: v }))'],
];
for (const [what, from, to] of EVAL_MUTANTS) {
  let m;
  try {
    m = await EVAL_LOADER.mutate('ui-pieces-eval.mjs', [[from, to]]);
  } catch (e) {
    check(`…mutant caught: ${what}`, false, `the mutant could not be built: ${e && e.message}`);
    continue;
  }
  check(`…mutant caught: ${what}`, evaluatorRules(m).some(([, holds]) => !holds));
}

// ---------------------------------------------------------------------------
// The record's commands
// ---------------------------------------------------------------------------

console.log('');
console.log('check-ui-pieces: --update-record and --record');
mkdirSync(DIR, { recursive: true });
const RECORD_COPY = join(DIR, 'record-copy.json');
const firstRowFile = Object.keys(RECORD.rows)[0];
const firstBadgeFile = Object.keys(RECORD.badges)[0];

/** The update run on a copy of the record changed by `change`, against the reading `given`: { status, written, lines, after }. */
async function updateCase(change, flags, given = NOW) {
  const copy = JSON.parse(FIXTURE_TEXT);
  change(copy);
  const text = `${JSON.stringify(copy, null, 1)}\n`;
  writeFileSync(RECORD_COPY, text);
  const lines = [];
  const { status } = await updateRecord(appSource, RECORD_COPY, new Set(flags), (l) => lines.push(l), given);
  const after = readFileSync(RECORD_COPY, 'utf8');
  return { status, written: after !== text, lines, after };
}
const nothing = await updateCase(() => {}, []);
check('nothing differs: "nothing written", and the record is left as it is', nothing.status === 'nothing' && !nothing.written, nothing.lines.join(' | '));
const children = await updateCase((r) => { r.rows[firstRowFile][0].children = '3 chars, sha256 0'; }, []);
check('only the children of a row place differ: written without a flag, and the record written is the tree as read (nothing differs from it after)',
  children.status === 'written' && children.written && differencesOf(JSON.parse(children.after), NOW).length === 0 && children.lines.some((l) => / children: /.test(l)), children.lines.join(' | '));
const KINDS = [
  ['an attribute of a row place', '--accept-attribute-changes', (r) => { r.rows[firstRowFile][0].attributes.label = '"Elsewhere"'; }, / attributes: label "Elsewhere" -> /],
  ['the function a row place sits in', '--accept-element-changes', (r) => { r.rows[firstRowFile][0].within = 'Elsewhere'; }, / element: within "Elsewhere" -> /],
  ['what a badge place draws', '--accept-rendering-changes', (r) => { const p = r.badges[firstBadgeFile][0]; const k = Object.keys(p.cases)[0]; p.cases[k] = '0000000000000000'; }, / rendering: 1 of \d+ cases drawn differently/],
  ['what a row component draws', '--accept-rendering-changes', (r) => { const c = r.copies[ROW_COPIES[0]]; const k = Object.keys(c.cases)[0]; c.cases[k] = '0000000000000000'; }, / rendering: 1 of \d+ cases drawn differently/],
  ['a row place gone from the tree', '--accept-places-added-or-gone', (r) => { r.rows[firstRowFile].push({ ...r.rows[firstRowFile][0], within: 'Gone' }); }, / gone: /],
  ['a badge place added to the tree', '--accept-places-added-or-gone', (r) => { r.badges[firstBadgeFile].shift(); }, / added: /],
];
for (const [what, flag, change, line] of KINDS) {
  const without = await updateCase(change, []);
  const other = await updateCase(change, Object.values(ACCEPT_FLAGS).filter((f) => f !== flag));
  const withFlag = await updateCase(change, [flag]);
  check(`${what}: printed, refused without ${flag} (nothing written, exit 1) and with every other flag, written with it`,
    without.status === 'refused' && !without.written && without.lines.some((l) => line.test(l)) && without.lines.some((l) => l.includes(flag)) &&
      other.status === 'refused' && !other.written && withFlag.status === 'written' && withFlag.written && differencesOf(JSON.parse(withFlag.after), NOW).length === 0,
    `${without.lines.join(' | ')} || ${other.status} || ${withFlag.status}`);
}
const broken = JSON.parse(JSON.stringify(NOW));
broken.badges[firstBadgeFile][0] = { ...broken.badges[firstBadgeFile][0], problem: 'it names x, which this suite has no values for' };
const problem = await updateCase(() => {}, Object.values(ACCEPT_FLAGS), broken);
check('a place that cannot be drawn: refused with every flag, nothing written', problem.status === 'refused' && !problem.written && problem.lines.some((l) => /could not be drawn/.test(l)), problem.lines.join(' | '));
const runCommand = (args, env = {}) => spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...args], { cwd: APP_ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
writeFileSync(RECORD_COPY, FIXTURE_TEXT);
const unknown = runCommand(['--update-record', '--accept-everything'], { [RECORD_FILE_ENV]: RECORD_COPY });
check('a flag that is not one of the four is refused before anything is read (exit 1, the record copy unchanged)',
  unknown.status === 1 && /unknown flag\(s\) --accept-everything/.test(unknown.stdout) && readFileSync(RECORD_COPY, 'utf8') === FIXTURE_TEXT, `${unknown.status} ${unknown.stdout}`);
const whole = runCommand(['--update-record'], { [RECORD_FILE_ENV]: RECORD_COPY });
check('the command on the tree as it is, pointed at a copy of the record by the environment: "nothing differs", exit 0, the copy unchanged',
  whole.status === 0 && /nothing differs from the record; nothing written/.test(whole.stdout) && readFileSync(RECORD_COPY, 'utf8') === FIXTURE_TEXT, `${whole.status} ${whole.stdout}`);
const again = runCommand(['--record']);
check('--record refuses a tree that has the shared pieces (exit 1, the record unchanged)',
  again.status === 1 && /use --update-record\. Nothing written\./.test(again.stdout) && readFileSync(FIXTURE_FILE, 'utf8') === FIXTURE_TEXT, `${again.status} ${again.stdout}`);

console.log('');
console.log(`check-ui-pieces: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
