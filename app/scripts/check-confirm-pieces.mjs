// Entirely OFFLINE: the pieces of the one confirm layout in app/src/ui, held
// before any screen uses them, and WarningBox held to what it drew before
// they existed.
//
//   - Notice (src/ui/Notice.tsx): a notice box in three tones. Its warning
//     tone is a second implementation of WarningBox (src/ui/WarningBox.tsx),
//     which stays as it is until the slice that applies the tones makes it a
//     wrapper over Notice. Until then this suite holds both to one record
//     taken from the tree before Notice existed
//     (fixtures/warning-box-before.json): what each gives React, what a
//     screen reader is told, and the focus events with their delays and
//     cancellations, case for case.
//   - ConfirmSummary (src/ui/ConfirmSummary.tsx): the summary sentence.
//   - ConfirmDetails (src/ui/ConfirmDetails.tsx): the "Details" disclosure,
//     and the rule of the standing decision H-28 that nothing that warns or
//     asks is drawn inside it, held by its types (items are data), by a rule
//     on the source and by the type checker.
//   - ResultView (src/ui/ResultView.tsx): the five states a send ends in.
//   - The amount rule for a fee or a total (src/ui/fee-total-figure.ts) and
//     the row that shows such a figure with the exact one a tap away
//     (src/ui/FeeTotalRow.tsx).
//
// Node cannot render React Native, so each piece is taken from its file by
// ui-pieces-eval.mjs (React Native replaced by its stand-ins, the string
// table, the type scale and the speech helpers real) and drawn by a small
// stand-in React of this suite: state and refs kept between renders, effects
// run after each render when their dependencies change (the old cleanup
// first, children before their parent), every cleanup run on unmount, a
// View's ref given a handle named by its place in the tree, setTimeout and
// clearTimeout recorded and run on demand, and AccessibilityInfo's focus
// event recorded. Every useContext is answered with the case's value of
// WarningSpeechContext; any other context is refused. What it cannot show:
// pixels, the native side, or how TalkBack or VoiceOver read the result.
//
// The app's bundle step does not load these pieces (nothing imports them
// yet), so that step proves nothing about them; the type check of the app
// covers their files, and this suite draws every piece in every case.
//
// Every rule is shown to catch at least one planted mutant: a copy of the
// tree with one change (MUTANTS below), which must make the rule the mutant
// names fail. A mutant whose anchor is not found exactly once, or which
// changes no compiled code, is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-confirm-pieces.mjs
//
// Commands:
//
//   --mutant <id>          run every rule on the tree with that one mutant
//                          planted (the mutants' own section is left out); the
//                          rules the mutant names must print FAIL lines
//   --list-mutants         print each mutant's id and the rules it must break
//   --update-record        bring fixtures/confirm-pieces-record.json up to date
//                          from the tree: prints every difference, and writes
//                          only with --accept-rendering-changes (a case draws
//                          or speaks differently) and
//                          --accept-cases-added-or-gone (a case is new or gone)
//                          for the differences of those kinds
//   --record-warning-box   writes fixtures/warning-box-before.json; refused
//                          unless src/ui/WarningBox.tsx is byte for byte the
//                          file of commit b67b240, before Notice existed

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { check, failed, passed } from './harness.mjs';
import { APP_ROOT, appSource } from './source-query.mjs';
import { I18N, RN, THEME, createEvaluator, flattenStyle, inLanguage, standIn } from './ui-pieces-eval.mjs';
import { darkTheme, lightTheme } from '../src/theme-palette.ts';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const React = createRequire(join(APP_ROOT, 'package.json'))('react');
const DIR = join(HERE, `.mutants-confirm-pieces-${process.pid}`);
process.on('exit', () => rmSync(DIR, { recursive: true, force: true }));
const json = (v) => JSON.stringify(v);

const WARNING_BOX_REL = 'src/ui/WarningBox.tsx';
const NOTICE_REL = 'src/ui/Notice.tsx';
const SUMMARY_REL = 'src/ui/ConfirmSummary.tsx';
const DETAILS_REL = 'src/ui/ConfirmDetails.tsx';
const RESULT_REL = 'src/ui/ResultView.tsx';
const FIGURE_REL = 'src/ui/fee-total-figure.ts';
const FEE_ROW_REL = 'src/ui/FeeTotalRow.tsx';
const DETAIL_ROW_REL = 'src/ui/DetailRow.tsx';
const PIECE_FILES = [NOTICE_REL, SUMMARY_REL, DETAILS_REL, RESULT_REL, FIGURE_REL, FEE_ROW_REL];

const WARNING_BOX_RECORD_FILE = join(HERE, 'fixtures', 'warning-box-before.json');
const PIECES_RECORD_FILE = join(HERE, 'fixtures', 'confirm-pieces-record.json');
/** The commit whose WarningBox.tsx the record of WarningBox was taken from, and the SHA-256 of that file. */
const WARNING_BOX_BASE = { commit: 'b67b240', sha256: 'f51386d8b7f2660c6659a99a5c8a0850aeac363f6f1bb5dc0f2e5809b7a6493c' };
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

// ---------------------------------------------------------------------------
// The stand-in React
// ---------------------------------------------------------------------------

/** The theme the pieces are drawn with (useTheme answers it). */
const THEME_NOW = { value: THEME };
/** The three themes of a case: the symbolic one (each colour named), and the two palettes. */
const THEMES = { symbolic: THEME, light: lightTheme, dark: darkTheme };

/**
 * A stand-in React that keeps hook state per component instance (an instance
 * is a component at one place in the tree), and a session in which a piece is
 * mounted, laid out, pressed, updated, unmounted and its timers run, every
 * effect it has on the outside world recorded in order.
 */
function createRuntime() {
  const hosts = new Set(Object.values(RN).filter((v) => typeof v === 'function'));
  let frame = null;
  let instances = new Map();
  let seen = new Set();
  let pending = [];
  let dirty = false;
  let speech = false;
  let log = [];
  let drawnHosts = [];
  let refs = [];
  const handles = new Map();

  const next = () => {
    if (frame === null) throw new Error('a hook was called outside a render');
    return { inst: frame.inst, i: frame.index++, depth: frame.depth };
  };
  const hooks = {
    useState(initial) {
      const { inst, i } = next();
      if (!(i in inst.hooks)) inst.hooks[i] = { value: typeof initial === 'function' ? initial() : initial };
      const h = inst.hooks[i];
      const set = (v) => {
        const value = typeof v === 'function' ? v(h.value) : v;
        if (!Object.is(value, h.value)) {
          h.value = value;
          dirty = true;
        }
      };
      return [h.value, set];
    },
    useRef(initial) {
      const { inst, i } = next();
      if (!(i in inst.hooks)) inst.hooks[i] = { current: initial };
      return inst.hooks[i];
    },
    useEffect(fn, deps) {
      const { inst, i, depth } = next();
      const prev = inst.hooks[i];
      const changed = prev === undefined || deps === undefined || prev.deps === undefined || deps.length !== prev.deps.length ||
        deps.some((d, k) => !Object.is(d, prev.deps[k]));
      if (prev === undefined) inst.hooks[i] = { effect: true, deps, cleanup: null };
      if (changed) {
        inst.hooks[i].deps = deps;
        pending.push({ hook: inst.hooks[i], fn, depth });
      }
    },
    useContext(context) {
      next();
      if (!context || typeof context !== 'object' || context.defaultValue !== false) throw new Error('a context other than WarningSpeechContext (default false) was read');
      return speech;
    },
    createContext(defaultValue) {
      return { defaultValue, Provider: standIn('Context.Provider'), Consumer: standIn('Context.Consumer') };
    },
  };
  const react = { ...React, ...hooks };
  react.default = react;

  const unmountInstance = (inst) => {
    for (const h of inst.hooks) {
      if (h && h.effect && h.cleanup) {
        const c = h.cleanup;
        h.cleanup = null;
        c();
      }
    }
  };

  /** A host element's prop as plain data. */
  const propValue = (k, v) => {
    if (k === 'ref') return '‹ref›';
    if (/^(style|[A-Za-z]+Style)$/.test(k)) {
      if (typeof v === 'function') return { pressedFalse: flattenStyle(v({ pressed: false })), pressedTrue: flattenStyle(v({ pressed: true })) };
      return flattenStyle(v);
    }
    if (typeof v === 'function') return 'ƒ';
    if (v && typeof v === 'object') return JSON.parse(json(v));
    return v;
  };

  function drawNode(node, path, depth) {
    if (node === null || node === undefined || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return { array: node.map((n, k) => drawNode(n, `${path}.${k}`, depth)) };
    if (!React.isValidElement(node)) return `(not an element: ${json(node)})`;
    const { type, props } = node;
    const keyed = node.key === null || node.key === undefined ? {} : { key: node.key };
    if (type === React.Fragment) return { fragment: true, ...keyed, children: drawNode(props.children, `${path}.f`, depth) };
    if (hosts.has(type) || (typeof type === 'function' && /^Context\./.test(type.name))) {
      const name = type.name;
      if (props.ref && typeof props.ref === 'object') {
        if (!handles.has(path)) handles.set(path, { handle: `${name} at ${path}` });
        props.ref.current = handles.get(path);
        refs.push(props.ref);
      }
      const out = {};
      for (const k of Object.keys(props).sort()) {
        if (k === 'children' || props[k] === undefined) continue;
        out[k] = propValue(k, props[k]);
      }
      drawnHosts.push({ el: name, path, props });
      return { el: name, ...keyed, props: out, children: drawNode(props.children, `${path}>`, depth) };
    }
    if (typeof type === 'function') {
      const key = `${path}/${type.name}${node.key === null ? '' : `#${node.key}`}`;
      let inst = instances.get(key);
      if (!inst) {
        inst = { hooks: [] };
        instances.set(key, inst);
      }
      seen.add(key);
      const outer = frame;
      frame = { inst, index: 0, depth };
      let rendered;
      try {
        rendered = type(props);
      } finally {
        frame = outer;
      }
      return drawNode(rendered, path, depth + 1);
    }
    return `(an element of an unknown kind: ${String(type)})`;
  }

  function commit(element) {
    seen = new Set();
    pending = [];
    drawnHosts = [];
    refs = [];
    const drawing = drawNode(element, 'r', 0);
    for (const [key, inst] of [...instances]) {
      if (!seen.has(key)) {
        unmountInstance(inst);
        instances.delete(key);
      }
    }
    // Children's effects run before their parent's; within a component, in order.
    const order = pending.map((p, k) => ({ ...p, k })).sort((a, b) => b.depth - a.depth || a.k - b.k);
    for (const p of order) {
      if (p.hook.cleanup) {
        const c = p.hook.cleanup;
        p.hook.cleanup = null;
        c();
      }
    }
    for (const p of order) {
      const r = p.fn();
      p.hook.cleanup = typeof r === 'function' ? r : null;
    }
    return drawing;
  }

  /**
   * Runs `script(s)` in a session: the theme, the context's value and the
   * language of the case, timers recorded and run only by `s.flush()`.
   */
  function session({ theme, speech: speechValue = false, lang = 'en' }, script) {
    const timers = new Map();
    let nextTimer = 0;
    log = [];
    instances = new Map();
    handles.clear();
    THEME_NOW.value = theme;
    speech = speechValue;
    let element = null;
    let drawing = null;
    const realSet = globalThis.setTimeout;
    const realClear = globalThis.clearTimeout;
    const settle = () => {
      dirty = false;
      drawing = element === null ? null : commit(element);
      for (let n = 0; dirty && n < 20; n += 1) {
        dirty = false;
        drawing = commit(element);
      }
      dirty = false;
      return drawing;
    };
    const s = {
      mount(el) {
        element = el;
        return settle();
      },
      update(el) {
        element = el;
        return settle();
      },
      layout() {
        for (const h of drawnHosts) if (typeof h.props.onLayout === 'function') h.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 48 } } });
        return dirty ? settle() : drawing;
      },
      /** Presses the first drawn host that has onPress and for which `which` holds; returns the drawing after. */
      press(which = () => true) {
        const h = drawnHosts.find((x) => typeof x.props.onPress === 'function' && which(x));
        if (!h) throw new Error('nothing to press');
        h.props.onPress();
        return dirty ? settle() : drawing;
      },
      unmount() {
        for (const inst of instances.values()) unmountInstance(inst);
        instances = new Map();
        for (const r of refs) r.current = null;
        element = null;
        drawing = null;
        log.push(['unmounted']);
      },
      flush() {
        while (timers.size > 0) {
          const [id, fn] = timers.entries().next().value;
          timers.delete(id);
          log.push(['timer runs', `t${id}`]);
          fn();
        }
        return dirty ? settle() : drawing;
      },
      get hosts() {
        return drawnHosts;
      },
      get log() {
        return log;
      },
    };
    globalThis.setTimeout = (fn, ms) => {
      nextTimer += 1;
      timers.set(nextTimer, fn);
      log.push(['timer set', `t${nextTimer}`, ms]);
      return nextTimer;
    };
    globalThis.clearTimeout = (id) => {
      log.push(['timer cleared', `t${id}`]);
      timers.delete(id);
    };
    try {
      return inLanguage(lang, () => script(s));
    } finally {
      globalThis.setTimeout = realSet;
      globalThis.clearTimeout = realClear;
      speech = false;
      THEME_NOW.value = THEME;
    }
  }

  const accessibilityInfo = {
    sendAccessibilityEvent: (target, type) => log.push(['accessibility event', target && target.handle ? target.handle : json(target), type]),
  };
  return { react, session, accessibilityInfo };
}

const RT = createRuntime();
const h = (type, props, ...children) => React.createElement(type, props, ...children);

// ---------------------------------------------------------------------------
// Loading the pieces of a tree
// ---------------------------------------------------------------------------

let scratch = 0;
/** The pieces of tree `q`, compiled into a folder of their own; each export loaded once. */
function piecesOf(q) {
  const ev = createEvaluator(q, join(DIR, `e${(scratch += 1)}`), {
    files: { 'src/theme.ts': { useTheme: () => THEME_NOW.value } },
    packages: { react: RT.react, 'react-native': { ...RN, AccessibilityInfo: RT.accessibilityInfo } },
  });
  const cache = new Map();
  const get = (rel, name) => {
    const key = `${rel}#${name}`;
    if (!cache.has(key)) cache.set(key, ev.component(rel, name));
    return cache.get(key);
  };
  return { q, get };
}

// ---------------------------------------------------------------------------
// The cases
// ---------------------------------------------------------------------------

/** Two children of each kind a notice can be given: the first is shown, then it changes to the second and back. */
const CHILDREN = {
  entry: [en['broadcast.unknown.title'], en['broadcast.open.title']],
  plain: ['This sentence is not an entry of the string table.', 'Nor is this second sentence.'],
  element: [h(RN.Text, null, 'An element child'), h(RN.Text, null, 'Another element child')],
};
const NOTICE_CASES = [];
for (const child of Object.keys(CHILDREN)) {
  for (const announce of [false, true]) {
    for (const speech of [false, true]) {
      for (const lang of ['en', 'es']) {
        for (const theme of Object.keys(THEMES)) NOTICE_CASES.push({ child, announce, speech, lang, theme });
      }
    }
  }
}
const caseKey = (c) => Object.entries(c).map(([k, v]) => `${k}=${v}`).join(' ');

/**
 * A notice-like piece through its life: drawn, laid out, its timer run, its
 * text changed (the timer run again), changed back, unmounted before that
 * timer ran, and the timers run once more. What it draws at each step and
 * everything it did outside are recorded.
 */
function noticeLife(make, c) {
  const [a, b] = CHILDREN[c.child];
  return RT.session({ theme: THEMES[c.theme], speech: c.speech, lang: c.lang }, (s) => {
    const drawn = s.mount(make(a, c.announce));
    s.layout();
    s.flush();
    const changed = s.update(make(b, c.announce));
    s.flush();
    s.update(make(a, c.announce));
    s.unmount();
    s.flush();
    return { drawn, changed, log: s.log.slice() };
  });
}

async function warningBoxLives(p) {
  const WarningBox = await p.get(WARNING_BOX_REL, 'WarningBox');
  return Object.fromEntries(NOTICE_CASES.map((c) => [caseKey(c), noticeLife((child, announce) => h(WarningBox, { announce }, child), c)]));
}
async function noticeLives(p, tone) {
  const Notice = await p.get(NOTICE_REL, 'Notice');
  return Object.fromEntries(NOTICE_CASES.map((c) => [caseKey(c), noticeLife((child, announce) => h(Notice, { tone, announce }, child), c)]));
}

/** A look made of plain objects, so that a drawing names each part of the look it used. */
const LOOK = { row: { lookRow: 1 }, divided: true, label: { lookLabel: 1 }, value: { lookValue: 1 }, monoValue: { lookMono: 1 }, sub: { lookSub: 1 } };
const ITEMS = [
  { kind: 'row', label: 'Nonce', value: '7' },
  { kind: 'row', label: 'Call data', value: '0xa9059cbb', mono: true, sub: '4 bytes', valueSpoken: { accessibilityLabel: 'Call data starting a9059cbb' } },
  { kind: 'line', text: 'The simulation of this transfer passed.', spoken: { accessibilityLabel: 'Simulation passed' } },
];
/** The later kinds and flags: a heading, a sentence kept in the text colour and selectable, and a sentence muted by name. */
const KIND_ITEMS = [
  { kind: 'heading', text: 'What this sends', spoken: { accessibilityLabel: 'What this sends, heading' } },
  { kind: 'line', text: 'Supply 1.5 USDC to the pool 0xBfC9…2Eff.', selectable: true, tone: 'text', spoken: { accessibilityLabel: 'Supply 1.5 USDC to the pool' } },
  { kind: 'line', text: 'Worst case at 3 gwei.', tone: 'muted' },
  { kind: 'heading', text: 'Written into the call' },
];
/** Both lists of items the disclosure is drawn with, by name. */
const ITEM_LISTS = { ITEMS, KIND_ITEMS };
const FEE_CASES = {
  exact: { label: 'Network fee', feeOrTotal: 21000000000000n, decimals: 18, symbol: 'ETH' },
  shortened: { label: 'Network fee', feeOrTotal: 123456789012345678n, decimals: 18, symbol: 'ETH' },
  shortenedWithSub: { label: 'Total', feeOrTotal: 1234567891n, decimals: 6, symbol: 'USDC', sub: '≈ $1,234.57' },
};
const marks = (kind) => ({
  title: `TITLE of ${kind}`,
  waiting: `WAITING of ${kind}`,
  outcome: `OUTCOME of ${kind}`,
  sentence: `SENTENCE of ${kind}`,
});
const named = (name) => Object.assign(() => undefined, { handlerName: name });
const RESULT_STATES = {
  sent: { kind: 'sent', title: marks('sent').title, onDone: named('onDone') },
  sentToBundler: { kind: 'sentToBundler', title: marks('sentToBundler').title, waiting: marks('sentToBundler').waiting, onDone: named('onDone') },
  included: { kind: 'included', title: marks('included').title, outcome: marks('included').outcome, onDone: named('onDone') },
  reverted: { kind: 'reverted', title: marks('reverted').title, sentence: marks('reverted').sentence, onDone: named('onDone') },
  notKnown: { kind: 'notKnown', title: marks('notKnown').title, sentence: marks('notKnown').sentence, onBack: named('onBack') },
};
const SCREEN_PART = h(RN.Text, null, 'WHAT THE SCREEN GIVES');

/** The texts of a drawing, in order. */
function textsOf(d) {
  if (d === null || d === undefined) return [];
  if (typeof d === 'string') return [d];
  if (d.array) return d.array.flatMap(textsOf);
  if (d.fragment) return textsOf(d.children);
  return textsOf(d.children);
}
/** Every host node of a drawing, depth first. */
function nodesOf(d) {
  if (d === null || d === undefined || typeof d === 'string') return [];
  if (d.array) return d.array.flatMap(nodesOf);
  if (d.fragment) return nodesOf(d.children);
  return [d, ...nodesOf(d.children)];
}
/** The children of a host node as a flat list (a single child is a list of one; lists and fragments opened; empty slots left out). */
const childList = (d) => (d === null || d === undefined ? [] : d.array ? d.array.flatMap(childList) : d.fragment ? childList(d.children) : [d]);

/** The record of the new pieces: every case of every piece, as drawn and as lived. */
async function piecesRecord(p) {
  const out = {};
  // The warning tone is held to the record of WarningBox instead.
  for (const tone of ['danger', 'info']) {
    const lives = await noticeLives(p, tone);
    for (const [k, v] of Object.entries(lives)) out[`Notice tone=${tone} ${k}`] = v;
  }
  const Summary = await p.get(SUMMARY_REL, 'ConfirmSummary');
  const Details = await p.get(DETAILS_REL, 'ConfirmDetails');
  const FeeRow = await p.get(FEE_ROW_REL, 'FeeTotalRow');
  const Result = await p.get(RESULT_REL, 'ResultView');
  for (const theme of Object.keys(THEMES)) {
    for (const lang of ['en', 'es']) {
      for (const spoken of [false, true]) {
        out[`ConfirmSummary spoken=${spoken} lang=${lang} theme=${theme}`] = RT.session({ theme: THEMES[theme], lang }, (s) => ({
          drawn: s.mount(h(Summary, { text: 'Send 0.25 USDC to 0x12…34ab', theme: THEMES[theme], ...(spoken ? { spoken: { accessibilityLabel: 'Send (amount hidden) USDC' } } : {}) })),
        }));
      }
      out[`ConfirmDetails lang=${lang} theme=${theme}`] = RT.session({ theme: THEMES[theme], lang }, (s) => {
        const closed = s.mount(h(Details, { items: ITEMS, theme: THEMES[theme], look: LOOK }));
        const open = s.press();
        const closedAgain = s.press();
        return { closed, open, closedAgain };
      });
      out[`ConfirmDetails headings, tones and selectable lines lang=${lang} theme=${theme}`] = RT.session({ theme: THEMES[theme], lang }, (s) => {
        const closed = s.mount(h(Details, { items: KIND_ITEMS, theme: THEMES[theme], look: LOOK }));
        const open = s.press();
        const closedAgain = s.press();
        return { closed, open, closedAgain };
      });
      for (const [name, fee] of Object.entries(FEE_CASES)) {
        out[`FeeTotalRow ${name} lang=${lang} theme=${theme}`] = RT.session({ theme: THEMES[theme], lang }, (s) => {
          const closed = s.mount(h(FeeRow, { look: LOOK, theme: THEMES[theme], ...fee }));
          if (name === 'exact') return { closed };
          const open = s.press();
          const closedAgain = s.press();
          return { closed, open, closedAgain };
        });
      }
      for (const [name, state] of Object.entries(RESULT_STATES)) {
        out[`ResultView ${name} lang=${lang} theme=${theme}`] = RT.session({ theme: THEMES[theme], lang }, (s) => {
          const drawn = s.mount(h(Result, { state, theme: THEMES[theme] }, ...(name === 'notKnown' ? [] : [SCREEN_PART])));
          s.layout();
          s.flush();
          return { drawn, log: s.log.slice() };
        });
      }
    }
  }
  return JSON.parse(json(out));
}

// ---------------------------------------------------------------------------
// The amount rule's table
// ---------------------------------------------------------------------------

/** A decimal text in base units with `decimals` decimals (the table's figures are exact). */
function baseUnits(text, decimals) {
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > decimals) throw new Error(`${text} has more than ${decimals} decimals`);
  return BigInt(whole + fraction.padEnd(decimals, '0'));
}
const UINT256_MAX = (1n << 256n) - 1n;
/**
 * [asset, decimals, exact figure (a decimal text, or a bigint of base units),
 * the text shown, shortened]. The first 28 rows are the worked examples the
 * rule was reviewed with (computed then by a script of their own, which is
 * not part of this repository); the rest are the edges: zero, exactly six
 * significant digits, carries, long integer parts, eighteen decimals, a
 * figure that floating point would lose, and the largest uint256.
 */
const TABLE = [
  ['ETH', 18, '0.000021', '0.000021', false],
  ['ETH', 18, '0.000021000000000001', '≤ 0.0000210001', true],
  ['ETH', 18, '0.000000000003612', '0.000000000003612', false],
  ['ETH', 18, '0.000000000000000001', '0.000000000000000001', false],
  ['ETH', 18, '0.000000000000000123', '0.000000000000000123', false],
  ['ETH', 18, '0.123456789012345678', '≤ 0.123457', true],
  ['ETH', 18, '0.123456', '0.123456', false],
  ['ETH', 18, '0.333333333333333333', '≤ 0.333334', true],
  ['ETH', 18, '0.666666666666666666', '≤ 0.666667', true],
  ['ETH', 18, '9.9999951', '≤ 10', true],
  ['ETH', 18, '0.000123456000000001', '≤ 0.000123457', true],
  ['ETH (total: 0.1 + a fee)', 18, '0.100021000000000001', '≤ 0.100022', true],
  ['ETH', 18, '123456', '123456', false],
  ['ETH', 18, '1234567.89', '≤ 1234570', true],
  ['ETH', 18, '0', '0', false],
  ['USDC', 6, '0.000001', '0.000001', false],
  ['USDC', 6, '0.5', '0.5', false],
  ['USDC', 6, '1234.567891', '≤ 1234.57', true],
  ['USDC', 6, '1000000.000001', '≤ 1000010', true],
  ['BTC', 8, '0.0000141', '0.0000141', false],
  ['BTC', 8, '0.12345679', '≤ 0.123457', true],
  ['BTC', 8, '21000000.00000001', '≤ 21000100', true],
  ['DOGE', 8, '1.23456789', '≤ 1.23457', true],
  ['DOGE', 8, '0.0226', '0.0226', false],
  ['SOL', 9, '0.000005', '0.000005', false],
  ['SOL', 9, '0.00203928', '0.00203928', false],
  ['SOL', 9, '0.002044281', '≤ 0.00204429', true],
  ['SOL', 9, '1.000000001', '≤ 1.00001', true],
  // The edges.
  ['zero base units, no decimals', 0, '0', '0', false],
  ['exactly six significant digits, eighteen decimals', 18, '0.999999', '0.999999', false],
  ['exactly six significant digits that fill the base units (six digits, no decimals)', 0, '999999', '999999', false],
  ['six significant digits and trailing zeros in the base units', 0, '123456000000', '123456000000', false],
  ['seven significant digits, the seventh a 1', 0, '1000001', '≤ 1000010', true],
  ['a carry that adds a digit (999999.5 rounds up to 1000000)', 6, '999999.5', '≤ 1000000', true],
  ['a carry that adds a digit right of the point', 18, '0.0000999999001', '≤ 0.0001', true],
  ['an integer part longer than six digits, with a fraction', 6, '87654321.000001', '≤ 87654400', true],
  ['eighteen decimals, every one significant', 18, '0.987654321987654321', '≤ 0.987655', true],
  ['the smallest eighteen-decimal unit above a six-digit figure (below floating point\'s precision)', 18, '0.100000000000000001', '≤ 0.100001', true],
  // 2^256 - 1 has 78 digits and begins 115792089…: rounded up at the sixth, 115793 and 72 zeros.
  ['the largest value a uint256 holds, eighteen decimals', 18, UINT256_MAX, `≤ 115793${'0'.repeat(54)}`, true],
  ['the largest value a uint256 holds, no decimals', 0, UINT256_MAX, `≤ 115793${'0'.repeat(72)}`, true],
];

/** The number of significant digits of a decimal text (leading and trailing zeros not counted; 0 for zero). */
function significantDigits(text) {
  const digits = text.replace('.', '').replace(/^0+/, '').replace(/0+$/, '');
  return digits.length;
}

/** A fixed-seed generator of 32-bit numbers (xorshift32), so that the property check draws the same figures every run. */
function generator(seed) {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x;
  };
}
/** 3,000 figures over the range: lengths of 1 to 78 base-unit digits, runs of zeros and nines, decimals of 0 to 30. */
const PROPERTY_FIGURES = (() => {
  const next = generator(0x5eed31);
  const out = [];
  const decimalsChoices = [0, 2, 6, 8, 9, 18, 18, 18, 24, 30];
  for (let n = 0; n < 3000; n += 1) {
    const length = 1 + (next() % 78);
    let digits = String(1 + (next() % 9));
    const style = next() % 4;
    for (let k = 1; k < length; k += 1) {
      if (style === 1 && k > 6) digits += '0';
      else if (style === 2 && k > 6) digits += '9';
      else if (style === 3 && k > 6 && k < length - 1) digits += '0';
      else digits += String(next() % 10);
    }
    let value = BigInt(digits);
    if (value > UINT256_MAX) value = UINT256_MAX - BigInt(next());
    out.push({ value, decimals: decimalsChoices[next() % decimalsChoices.length] });
  }
  out.push({ value: 0n, decimals: 18 }, { value: UINT256_MAX, decimals: 18 }, { value: 999999n, decimals: 0 }, { value: 1000001n, decimals: 0 });
  return out;
})();
const tenTo = (n) => {
  let p = 1n;
  for (let i = 0; i < n; i++) p *= 10n;
  return p;
};

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

const RULE = {
  table: 'the amount rule: every row of the table (the review\'s 28 worked examples and the edges) gives the text shown, the figure and the exact figure, and says whether it was shortened',
  property: 'the amount rule over 3,004 figures from a fixed seed: the figure shown is never below the exact one, is the exact one whenever it was not shortened, has at most six significant digits and is written with "≤ " when it was, and is less than one unit of the sixth significant digit above the exact figure',
  refusals: 'the amount rule refuses a negative figure, a figure that is not a bigint, and decimals that are not a whole number of zero or more',
  noFloat: 'the amount rule\'s file imports nothing and, in its compiled code, uses no floating point (no Number(), parseFloat, Math, toFixed or toPrecision) and no bigint exponentiation',
  warningBoxFile: 'src/ui/WarningBox.tsx is byte for byte the file the record of WarningBox was taken from (commit b67b240, before Notice existed)',
  warningBox: 'WarningBox draws, speaks and moves the focus exactly as the record holds, in each of its 72 cases (three kinds of child, announce or not, inside WarningSpeechContext or not, English and Spanish, three themes)',
  noticeWarning: 'Notice tone="warning" draws, speaks and moves the focus exactly as WarningBox did when the record was taken, case for case, effects included (the focus event, its delay, its cancellation on unmount, the focus moved again when the text changes)',
  noticeDangerLook: 'Notice tone="danger" draws the danger surface with a danger border, a warning glyph in the danger colour and then the body in the text colour, laid out in a row, with WarningBox\'s radius, border, padding and text size',
  noticeDangerSpeech: 'Notice tone="danger" is spoken and announced as the warning tone is: "Warning: " and its sentence only inside WarningSpeechContext, the same accessibility props on its box and its body, and the same focus events, in every case',
  noticeInfoLook: 'Notice tone="info" draws the card fill with the control border and the body in the text colour, no glyph, with WarningBox\'s radius, border, padding and text size, and is announced as the warning tone is (the same box props and focus events)',
  noticeInfoSpeech: 'Notice tone="info" is never spoken as a warning, inside WarningSpeechContext or not',
  noticeGlyph: 'the glyph of a danger notice is hidden from a screen reader (accessibilityElementsHidden, importantForAccessibility "no")',
  summary: 'ConfirmSummary draws one Text: the sentence as given (no translation of its own), at the bodyStrong step in the text colour, with the speech it is given spread on it',
  detailsClosed: 'ConfirmDetails is closed when it is drawn: its control alone, no line of its items',
  detailsControl: 'ConfirmDetails\' control is a button named "Details" (the entry confirm.details, in the app\'s language) whose state says collapsed, then expanded once pressed',
  detailsTarget: 'ConfirmDetails\' control has a touch target of at least 48 by 48 dp (minWidth and minHeight)',
  detailsArrow: 'ConfirmDetails\' arrow (▸ closed, ▾ open) is hidden from a screen reader, and the label is drawn beside it; both in the accent colour',
  detailsOpen: 'opened, ConfirmDetails draws each item in order: a row exactly as DetailRow draws it; a line as text with its speech, muted unless its tone is "text", selectable only when it says so; a heading as muted semibold text with the header role and its speech; pressed again, it closes',
  detailsData: 'the items of ConfirmDetails are closed data: each kind of ConfirmDetailItem holds only a kind, texts, flags, the tone "muted" or "text" and speech props (no element, component or function), the piece takes only items, theme and look, and draws nothing else it is given',
  detailsSites: 'no place of the app gives ConfirmDetails children, a spread, an element or a piece that warns or asks (a notice, a warning box, a consent switch, a simulation override, a risk or balance preview), and its file imports none of them (H-28: nothing that warns or asks is drawn inside the fold)',
  detailsTypes: 'the type checker refuses an element given to ConfirmDetails as an item, as a child and as a heading\'s text, and a line in a tone other than muted or text, and accepts plain items of every kind',
  feeExact: 'FeeTotalRow with a figure of at most six significant digits draws exactly what DetailRow draws with the exact figure and the symbol',
  feeShortened: 'FeeTotalRow with a longer figure draws the label, then a button whose text is "≤ " and the figure rounded up with the symbol, spoken "at most" and that figure (confirm.spoken.atMost), with the hint confirm.exact.hint, a polite live region, a collapsed state and a target of at least 48 by 48 dp; no exact line yet',
  feeOpen: 'pressed, FeeTotalRow\'s button is expanded, its spoken name also carries the exact line, and the exact line (confirm.exact: the exact figure with the symbol) is drawn right after it, selectable and muted; pressed again, the line goes and the name is "at most" alone',
  feeSub: 'FeeTotalRow draws the line under the value (a fiat value) after the button, muted, in both kinds of row',
  resultWords: 'ResultView draws each state\'s own words in their place and no other state\'s: the title as a header, then the reverted sentence, the waiting line or the outcome line, then what the screen gives, then the button',
  resultTone: 'ResultView draws a reverted send\'s sentence as an announced danger notice and an outcome that is not known as an announced warning notice, exactly as Notice draws them (focus events included); the other states draw no notice',
  resultButtons: 'ResultView has one button in each state: "Done" (send.done) calling onDone, or, when the outcome is not known, "Back" (send.back, secondary) calling onBack and nothing that sends',
  resultNotKnown: 'ResultView never says "Not sent" when the outcome is not known, and draws nothing else the screen gives in that state',
  strings: 'the four new entries hold their English and their Spanish draft exactly, with the same placeholders, in one delimited block at the end of each table',
  hygiene: 'the pieces\' files hold no colour literal, never ask whether a screen reader runs, and import nothing from the wallet folder or the key vault',
  record: 'the new pieces draw, speak and move the focus as the record of the pieces holds (fixtures/confirm-pieces-record.json), in every case',
};

/** The amount function of a tree. */
const figureOf = (p) => p.get(FIGURE_REL, 'feeOrTotalFigure');

/** Each rule: [name, async (p) => problems]. A rule holds when it returns no problem. */
const RULES = [
  [RULE.table, async (p) => {
    const f = await figureOf(p);
    const out = [];
    for (const [asset, decimals, exact, shown, shortened] of TABLE) {
      const value = typeof exact === 'bigint' ? exact : baseUnits(exact, decimals);
      let got;
      try {
        got = f({ feeOrTotal: value, decimals });
      } catch (e) {
        out.push(`${asset} ${exact}: threw ${e.message}`);
        continue;
      }
      const exactText = typeof exact === 'bigint' ? null : exact;
      const wantFigure = shown.replace(/^≤ /, '');
      if (got.shown !== shown || got.shortened !== shortened || got.figure !== wantFigure || (exactText !== null && got.exact !== exactText)) {
        out.push(`${asset} ${typeof exact === 'bigint' ? `${exact} base units` : exact}: got ${json(got)}, want shown ${shown}, shortened ${shortened}`);
      }
    }
    return out;
  }],
  [RULE.property, async (p) => {
    const f = await figureOf(p);
    const out = [];
    for (const { value, decimals } of PROPERTY_FIGURES) {
      let got;
      try {
        got = f({ feeOrTotal: value, decimals });
      } catch (e) {
        out.push(`${value}/${decimals}: threw ${e.message}`);
        continue;
      }
      const shownValue = baseUnits(got.figure, decimals);
      const exactValue = baseUnits(got.exact, decimals);
      const unit = tenTo(Math.max(0, value.toString().length - 6));
      const why = [];
      if (exactValue !== value) why.push('the exact figure is not the value');
      if (shownValue < value) why.push('shown below the exact figure');
      if (!got.shortened && (got.figure !== got.exact || got.shown !== got.exact)) why.push('not shortened but not the exact figure');
      if (got.shortened && significantDigits(got.figure) > 6) why.push('shortened to more than six significant digits');
      if (got.shortened && got.shown !== `≤ ${got.figure}`) why.push('shortened without "≤ "');
      if (got.shortened && shownValue <= value) why.push('shortened but not above the exact figure');
      if (shownValue - value >= unit) why.push('a unit of the sixth significant digit or more above the exact figure');
      if (why.length > 0) out.push(`${value} base units, ${decimals} decimals: ${why.join(', ')} (${json(got)})`);
      if (out.length >= 5) break;
    }
    return out;
  }],
  [RULE.refusals, async (p) => {
    const f = await figureOf(p);
    const out = [];
    const refused = (args, what) => {
      try {
        f(args);
        out.push(`${what} was not refused`);
      } catch {
        // Refused, as it must be.
      }
    };
    refused({ feeOrTotal: -1n, decimals: 18 }, 'a negative figure');
    refused({ feeOrTotal: 21000, decimals: 18 }, 'a number instead of a bigint');
    refused({ feeOrTotal: 1n, decimals: -1 }, 'negative decimals');
    refused({ feeOrTotal: 1n, decimals: 1.5 }, 'decimals that are not whole');
    return out;
  }],
  [RULE.noFloat, async (p) => {
    const text = p.q.text(FIGURE_REL);
    const out = [];
    if (p.q.imports(FIGURE_REL).length > 0) out.push(`it imports ${p.q.imports(FIGURE_REL).map((i) => i.module).join(', ')}`);
    const code = ts.transpileModule(text, { compilerOptions: { removeComments: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
    for (const [re, what] of [[/\bNumber\s*\(/, 'Number()'], [/\bparseFloat\b/, 'parseFloat'], [/\bMath\./, 'Math'], [/\*\*/, '**'], [/toFixed|toPrecision/, 'toFixed or toPrecision']]) {
      if (re.test(code)) out.push(`its compiled code uses ${what}`);
    }
    return out;
  }],
  [RULE.warningBoxFile, async (p) => {
    const record = readWarningBoxRecord();
    const got = sha256(p.q.text(WARNING_BOX_REL));
    return got === record.source.sha256 && got === WARNING_BOX_BASE.sha256 ? [] : [`its SHA-256 is ${got}, the record's file's ${record.source.sha256}`];
  }],
  [RULE.warningBox, async (p) => compareLives(readWarningBoxRecord().cases, await warningBoxLives(p))],
  [RULE.noticeWarning, async (p) => compareLives(readWarningBoxRecord().cases, await noticeLives(p, 'warning'))],
  [RULE.noticeDangerLook, async (p) => {
    const lives = await noticeLives(p, 'danger');
    const out = [];
    for (const c of NOTICE_CASES) {
      const t = THEMES[c.theme];
      const d = lives[caseKey(c)].drawn;
      const kids = childList(d && d.children);
      const want = { backgroundColor: t.dangerSurface, borderColor: t.danger, borderRadius: 12, borderWidth: 1, flexDirection: 'row', gap: 8, padding: 14 };
      const glyph = kids[0];
      const body = kids[1];
      const problems = [];
      if (!d || d.el !== 'View' || json(d.props.style) !== json(want)) problems.push(`box ${json(d && d.props.style)}`);
      if (kids.length !== 2) problems.push(`${kids.length} children`);
      if (!glyph || glyph.el !== 'Text' || glyph.children !== '⚠' || json(glyph.props.style) !== json({ color: t.danger, fontSize: 14, lineHeight: 20 })) problems.push(`glyph ${json(glyph)}`);
      if (!body || body.el !== 'Text' || json(body.props.style) !== json({ color: t.text, flex: 1, fontSize: 14, lineHeight: 20 })) problems.push(`body ${json(body && body.props.style)}`);
      if (problems.length > 0) out.push(`${caseKey(c)}: ${problems.join('; ')}`);
      if (out.length >= 4) break;
    }
    return out;
  }],
  [RULE.noticeDangerSpeech, async (p) => sameSpeechAsWarning(await noticeLives(p, 'warning'), await noticeLives(p, 'danger'), true)],
  [RULE.noticeInfoLook, async (p) => {
    const warning = await noticeLives(p, 'warning');
    const lives = await noticeLives(p, 'info');
    const out = [];
    for (const c of NOTICE_CASES) {
      const t = THEMES[c.theme];
      const d = lives[caseKey(c)].drawn;
      const w = warning[caseKey(c)];
      const kids = childList(d && d.children);
      const problems = [];
      if (!d || json(d.props.style) !== json({ backgroundColor: t.card, borderColor: t.controlBorder, borderRadius: 12, borderWidth: 1, padding: 14 })) problems.push(`box ${json(d && d.props.style)}`);
      if (kids.length !== 1 || kids[0].el !== 'Text' || json(kids[0].props.style) !== json({ color: t.text, fontSize: 14, lineHeight: 20 })) problems.push(`children ${json(kids)}`);
      if (json(omit(d.props, ['style'])) !== json(omit(w.drawn.props, ['style']))) problems.push('box props differ from the warning tone\'s');
      if (json(lives[caseKey(c)].log) !== json(w.log)) problems.push('focus events differ from the warning tone\'s');
      if (problems.length > 0) out.push(`${caseKey(c)}: ${problems.join('; ')}`);
      if (out.length >= 4) break;
    }
    return out;
  }],
  [RULE.noticeInfoSpeech, async (p) => {
    const lives = await noticeLives(p, 'info');
    const out = [];
    for (const c of NOTICE_CASES) {
      for (const step of ['drawn', 'changed']) {
        const d = lives[caseKey(c)][step];
        if (nodesOf(d).some((n) => n.props.accessibilityLabel !== undefined)) out.push(`${caseKey(c)} (${step}): an accessibilityLabel ${json(nodesOf(d).map((n) => n.props.accessibilityLabel).filter(Boolean))}`);
      }
      if (out.length >= 4) break;
    }
    return out;
  }],
  [RULE.noticeGlyph, async (p) => {
    const lives = await noticeLives(p, 'danger');
    const out = [];
    for (const c of NOTICE_CASES) {
      const glyph = childList(lives[caseKey(c)].drawn.children)[0];
      if (!glyph || glyph.props.accessibilityElementsHidden !== true || glyph.props.importantForAccessibility !== 'no') out.push(`${caseKey(c)}: ${json(glyph && glyph.props)}`);
      if (out.length >= 2) break;
    }
    return out;
  }],
  [RULE.summary, async (p) => {
    const Summary = await p.get(SUMMARY_REL, 'ConfirmSummary');
    const out = [];
    for (const theme of Object.keys(THEMES)) {
      for (const lang of ['en', 'es']) {
        for (const spoken of [undefined, { accessibilityLabel: 'Send (amount hidden)' }]) {
          const text = en['broadcast.unknown.title'];
          const d = RT.session({ theme: THEMES[theme], lang }, (s) => s.mount(h(Summary, { text, theme: THEMES[theme], ...(spoken ? { spoken } : {}) })));
          const want = { el: 'Text', props: { ...(spoken ? { accessibilityLabel: spoken.accessibilityLabel } : {}), style: { color: THEMES[theme].text, fontSize: 16, fontWeight: '600' } }, children: text };
          if (json(d) !== json(want)) out.push(`theme=${theme} lang=${lang} spoken=${Boolean(spoken)}: ${json(d)}`);
        }
      }
    }
    return out;
  }],
  [RULE.detailsClosed, async (p) => detailsSteps(p, ({ closed, items }) => {
    const kids = childList(closed.children);
    const itemTexts = items.flatMap((item) => (item.kind === 'row' ? [item.label, item.value] : [item.text]));
    return kids.length === 1 && kids[0].el === 'Pressable' && !textsOf(closed).some((x) => itemTexts.includes(x)) ? null : `closed draws ${json(textsOf(closed))}`;
  })],
  [RULE.detailsControl, async (p) => detailsSteps(p, ({ closed, open, lang }) => {
    const c = childList(closed.children)[0];
    const o = childList(open.children)[0];
    const label = inLanguage(lang, () => I18N.t('confirm.details'));
    const ok = (n, expanded) => n && n.el === 'Pressable' && n.props.accessibilityRole === 'button' && n.props.accessibilityLabel === label && json(n.props.accessibilityState) === json({ expanded });
    return ok(c, false) && ok(o, true) ? null : `closed ${json(c && omit(c.props, ['style']))}, open ${json(o && omit(o.props, ['style']))}`;
  })],
  [RULE.detailsTarget, async (p) => detailsSteps(p, ({ closed }) => {
    const style = childList(closed.children)[0].props.style;
    return style.minWidth >= 48 && style.minHeight >= 48 ? null : `style ${json(style)}`;
  })],
  [RULE.detailsArrow, async (p) => detailsSteps(p, ({ closed, open, lang, theme }) => {
    const label = inLanguage(lang, () => I18N.t('confirm.details'));
    const parts = (d) => childList(childList(d.children)[0].children);
    const ok = (d, arrow) => {
      const [a, l] = parts(d);
      return a && a.children === arrow && a.props.accessibilityElementsHidden === true && a.props.importantForAccessibility === 'no' && a.props.style.color === theme.accent &&
        l && l.children === label && l.props.style.color === theme.accent;
    };
    return ok(closed, '▸') && ok(open, '▾') ? null : `closed ${json(parts(closed))}, open ${json(parts(open))}`;
  })],
  [RULE.detailsOpen, async (p) => {
    const DetailRow = await p.get(DETAIL_ROW_REL, 'DetailRow');
    return detailsSteps(p, ({ open, closedAgain, theme, themeName, lang, items }) => {
      const kids = childList(open.children);
      const rows = items.map((item) => {
        if (item.kind === 'line') {
          const colour = item.tone === 'text' ? theme.text : theme.textMuted;
          return { el: 'Text', props: { ...(item.spoken ?? {}), ...(item.selectable === true ? { selectable: true } : {}), style: { color: colour, fontSize: 13, lineHeight: 19 } }, children: item.text };
        }
        if (item.kind === 'heading') {
          // The stand-in lists a host's props in the order of their names.
          const props = Object.fromEntries(Object.entries({ accessibilityRole: 'header', ...(item.spoken ?? {}), style: { color: theme.textMuted, fontSize: 13, fontWeight: '600', marginTop: 4 } }).sort(([x], [y]) => (x < y ? -1 : 1)));
          return { el: 'Text', props, children: item.text };
        }
        const { kind, ...rest } = item;
        void kind;
        return RT.session({ theme, lang }, (s) => s.mount(h(DetailRow, { look: LOOK, theme, ...rest })));
      });
      const got = kids.slice(1).map((k) => omit(k, ['key']));
      if (json(got) !== json(JSON.parse(json(rows)))) return `theme=${themeName}: open draws ${json(got).slice(0, 300)}`;
      return childList(closedAgain.children).length === 1 ? null : 'pressed again, it stays open';
    });
  }],
  [RULE.detailsData, async (p) => {
    const out = [...detailsTypeProblems(p.q)];
    // Drawn with a stray prop that is an element, and with children, it draws neither.
    const Details = await p.get(DETAILS_REL, 'ConfirmDetails');
    const d = RT.session({ theme: THEME }, (s) => {
      s.mount(h(Details, { items: ITEMS, theme: THEME, look: LOOK, extra: h(RN.Text, null, 'STRAY') }, h(RN.Text, null, 'STRAY CHILD')));
      return s.press();
    });
    if (textsOf(d).some((x) => /STRAY/.test(x))) out.push('it draws an element it was given beside its items');
    return out;
  }],
  [RULE.detailsSites, async (p) => detailsSiteProblems(p.q)],
  [RULE.detailsTypes, async (p) => typeProbeProblems(p.q)],
  [RULE.feeExact, async (p) => {
    const DetailRow = await p.get(DETAIL_ROW_REL, 'DetailRow');
    const FeeRow = await p.get(FEE_ROW_REL, 'FeeTotalRow');
    const out = [];
    for (const theme of Object.keys(THEMES)) {
      for (const sub of [null, '≈ $0.07']) {
        const t = THEMES[theme];
        const fee = FEE_CASES.exact;
        const got = RT.session({ theme: t }, (s) => s.mount(h(FeeRow, { look: LOOK, theme: t, ...fee, sub, labelSpoken: { accessibilityLabel: 'Fee' } })));
        const want = RT.session({ theme: t }, (s) => s.mount(h(DetailRow, { look: LOOK, theme: t, label: fee.label, value: '0.000021 ETH', sub, labelSpoken: { accessibilityLabel: 'Fee' } })));
        if (json(got) !== json(want)) out.push(`theme=${theme} sub=${sub}: ${json(got).slice(0, 300)}`);
      }
    }
    return out;
  }],
  [RULE.feeShortened, async (p) => feeSteps(p, ({ closed, fee, lang, theme, figure }) => {
    const kids = childList(closed.children);
    const button = kids[1];
    const atMost = inLanguage(lang, () => I18N.t('confirm.spoken.atMost', { amount: `${figure} ${fee.symbol}` }));
    const hint = inLanguage(lang, () => I18N.t('confirm.exact.hint'));
    const problems = [];
    if (!kids[0] || kids[0].children !== fee.label || json(kids[0].props.style) !== json(flattenStyle({ ...LOOK.label, color: theme.textMuted }))) problems.push(`label ${json(kids[0])}`);
    if (!button || button.el !== 'Pressable') problems.push(`no button: ${json(kids.map((k) => k.el))}`);
    else {
      const b = button.props;
      if (b.accessibilityRole !== 'button' || b.accessibilityLabel !== atMost || b.accessibilityHint !== hint || b.accessibilityLiveRegion !== 'polite' ||
        json(b.accessibilityState) !== json({ expanded: false })) problems.push(`button ${json(omit(b, ['style']))}, want label ${atMost}`);
      if (!(b.style.minWidth >= 48 && b.style.minHeight >= 48)) problems.push(`target ${json(b.style)}`);
      const v = childList(button.children)[0];
      if (!v || v.children !== `≤ ${figure} ${fee.symbol}` || json(v.props.style) !== json(flattenStyle({ ...LOOK.value, color: theme.text }))) problems.push(`value ${json(v)}`);
    }
    if (textsOf(closed).some((x) => x.includes(fee.exactText))) problems.push('the exact figure is drawn before the button is pressed');
    return problems.length > 0 ? problems.join('; ') : null;
  })],
  [RULE.feeOpen, async (p) => feeSteps(p, ({ open, closedAgain, fee, lang, theme, figure }) => {
    const kids = childList(open.children);
    const button = kids[1];
    const atMost = inLanguage(lang, () => I18N.t('confirm.spoken.atMost', { amount: `${figure} ${fee.symbol}` }));
    const exactLine = inLanguage(lang, () => I18N.t('confirm.exact', { amount: `${fee.exactText} ${fee.symbol}` }));
    const problems = [];
    if (!button || json(button.props.accessibilityState) !== json({ expanded: true }) || button.props.accessibilityLabel !== `${atMost}. ${exactLine}`) problems.push(`button ${json(button && omit(button.props, ['style']))}`);
    const line = kids[2];
    if (!line || line.children !== exactLine || line.props.selectable !== true || json(line.props.style) !== json(flattenStyle({ ...LOOK.sub, color: theme.textMuted }))) problems.push(`exact line ${json(line)}, want ${exactLine}`);
    const again = childList(closedAgain.children);
    if (again.some((k) => k.children === exactLine) || again[1].props.accessibilityLabel !== atMost || json(again[1].props.accessibilityState) !== json({ expanded: false })) problems.push('pressed again, the exact line or the expanded name stays');
    return problems.length > 0 ? problems.join('; ') : null;
  })],
  [RULE.feeSub, async (p) => {
    const FeeRow = await p.get(FEE_ROW_REL, 'FeeTotalRow');
    const out = [];
    for (const [name, fee] of [['shortened', FEE_CASES.shortenedWithSub], ['exact', { ...FEE_CASES.exact, sub: '≈ $0.07' }]]) {
      const d = RT.session({ theme: THEME }, (s) => s.mount(h(FeeRow, { look: LOOK, theme: THEME, ...fee })));
      const kids = childList(d.children);
      const last = kids[kids.length - 1];
      if (!last || last.children !== fee.sub || json(last.props.style) !== json(flattenStyle({ ...LOOK.sub, color: THEME.textMuted }))) out.push(`${name}: ${json(last)}`);
    }
    return out;
  }],
  [RULE.resultWords, async (p) => resultSteps(p, ({ name, drawn, state }) => {
    const order = {
      sent: [state.title, 'WHAT THE SCREEN GIVES'],
      sentToBundler: [state.title, state.waiting, 'WHAT THE SCREEN GIVES'],
      included: [state.title, state.outcome, 'WHAT THE SCREEN GIVES'],
      reverted: [state.title, state.sentence, 'WHAT THE SCREEN GIVES'],
      notKnown: [state.title, state.sentence],
    }[name];
    const words = textsOf(drawn).filter((x) => /^(TITLE|WAITING|OUTCOME|SENTENCE) of |^WHAT THE SCREEN GIVES$/.test(x));
    const header = nodesOf(drawn).find((n) => n.props.accessibilityRole === 'header');
    if (json(words) !== json(order)) return `words ${json(words)}, want ${json(order)}`;
    if (!header || header.children !== state.title) return `the header is ${json(header && header.children)}`;
    return null;
  })],
  [RULE.resultTone, async (p) => {
    const Notice = await p.get(NOTICE_REL, 'Notice');
    return resultSteps(p, ({ name, drawn, log, theme, lang, state }) => {
      const tone = { reverted: 'danger', notKnown: 'warning' }[name] ?? null;
      const boxes = nodesOf(drawn).filter((n) => n.el === 'View' && n.props.style && [theme.dangerSurface, theme.warningSurface, theme.card].includes(n.props.style.backgroundColor) && n.props.style.borderWidth === 1);
      if (tone === null) return boxes.length === 0 && log.length === 0 ? null : `a notice drawn (${boxes.length}) or a focus event (${json(log)})`;
      const alone = RT.session({ theme, lang }, (s) => {
        const d = s.mount(h(Notice, { tone, announce: true }, state.sentence));
        s.layout();
        s.flush();
        return { d, log: s.log.slice() };
      });
      // The notice's place in the tree differs (alone it is the root); the handle of its box is named by that place.
      const strip = (x) => JSON.parse(json(x).replace(/ at r[>.0-9]*/g, ' at P'));
      if (boxes.length !== 1 || json(strip(boxes[0])) !== json(strip(alone.d))) return `the notice drawn is ${json(boxes[0]).slice(0, 200)}, Notice tone="${tone}" draws ${json(alone.d).slice(0, 200)}`;
      return json(strip(log)) === json(strip(alone.log)) ? null : `focus events ${json(log)}, Notice's ${json(alone.log)}`;
    });
  }],
  [RULE.resultButtons, async (p) => resultSteps(p, ({ name, drawn, lang, pressed }) => {
    const buttons = nodesOf(drawn).filter((n) => n.el === 'Pressable');
    const want = inLanguage(lang, () => I18N.t(name === 'notKnown' ? 'send.back' : 'send.done'));
    if (buttons.length !== 1) return `${buttons.length} buttons: ${json(buttons.map(textsOf))}`;
    if (json(textsOf(buttons[0])) !== json([want])) return `the button says ${json(textsOf(buttons[0]))}, want ${want}`;
    if (pressed !== (name === 'notKnown' ? 'onBack' : 'onDone')) return `pressing it calls ${pressed}`;
    if (name === 'notKnown' && buttons[0].props.style.pressedFalse.backgroundColor !== 'transparent') return 'the Back button is not the secondary kind';
    return null;
  })],
  [RULE.resultNotKnown, async (p) => {
    const Result = await p.get(RESULT_REL, 'ResultView');
    const out = [];
    const notSent = new Set([en['spl.send.notSentReason'].replace(' {reason}', ''), es['spl.send.notSentReason'].replace(' {reason}', ''), 'Not sent']);
    for (const lang of ['en', 'es']) {
      // Given children although its type forbids them, the state still draws only its own words.
      const d = RT.session({ theme: THEME, lang }, (s) => s.mount(h(Result, { state: RESULT_STATES.notKnown, theme: THEME }, SCREEN_PART)));
      const texts = textsOf(d);
      if (texts.some((x) => [...notSent].some((n) => x.includes(n)))) out.push(`${lang}: says "Not sent"`);
      if (texts.includes('WHAT THE SCREEN GIVES')) out.push(`${lang}: draws what the screen gives`);
    }
    return out;
  }],
  [RULE.strings, async (p) => {
    const want = {
      'confirm.details': ['Details', 'Detalles'],
      'confirm.exact': ['Exact: {amount}', 'Exacto: {amount}'],
      'confirm.exact.hint': ['Shows the exact figure', 'Muestra la cifra exacta'],
      'confirm.spoken.atMost': ['at most {amount}', 'como máximo {amount}'],
    };
    const out = [];
    for (const [id, [e, s]] of Object.entries(want)) {
      if (en[id] !== e || es[id] !== s) out.push(`${id}: ${json([en[id], es[id]])}`);
      if (I18N.placeholdersOf(e).join() !== I18N.placeholdersOf(s).join()) out.push(`${id}: placeholders differ`);
    }
    for (const rel of ['src/i18n/en.ts', 'src/i18n/es.ts']) {
      const text = p.q.text(rel);
      const b = text.lastIndexOf('// ---- BEGIN the pieces of the one confirm layout');
      const e = text.lastIndexOf('// ---- END the pieces of the one confirm layout ----');
      if (!(b > 0 && e > b && Object.keys(want).every((id) => { const at = text.indexOf(`'${id}'`); return at > b && at < e && text.indexOf(`'${id}'`, at + 1) < 0; }))) out.push(`${rel}: the entries are not in one delimited block`);
    }
    return out;
  }],
  [RULE.hygiene, async (p) => {
    const out = [];
    for (const rel of PIECE_FILES) {
      const colours = p.q.colourLiterals(rel);
      if (colours.length > 0) out.push(`${rel}: colour literal ${colours.map((c) => c.shown ?? c.value).join(', ')}`);
      if (/isScreenReaderEnabled|screenReaderChanged|isAccessibilityServiceEnabled|accessibilityServiceChanged/.test(p.q.text(rel))) out.push(`${rel} asks whether a screen reader runs`);
      for (const i of p.q.imports(rel)) {
        const target = i.module.startsWith('.') ? p.q.resolveModule(rel, i.module) : i.module;
        if (target && (target.startsWith('src/wallet/') || target.includes('storage'))) out.push(`${rel} imports ${target}`);
      }
    }
    return out;
  }],
  [RULE.record, async (p) => {
    if (!existsSync(PIECES_RECORD_FILE)) return [`${PIECES_RECORD_FILE} is missing`];
    return differences(JSON.parse(readFileSync(PIECES_RECORD_FILE, 'utf8')), await piecesRecord(p)).map((d) => d.line);
  }],
];

// ---------------------------------------------------------------------------
// What the rules share
// ---------------------------------------------------------------------------

function omit(o, keys) {
  return Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => !keys.includes(k)));
}

function readWarningBoxRecord() {
  return JSON.parse(readFileSync(WARNING_BOX_RECORD_FILE, 'utf8'));
}

/** The cases of `got` that differ from `want` (both keyed by case), as lines; a case missing from either is a line too. */
function compareLives(want, got) {
  const out = [];
  for (const k of new Set([...Object.keys(want), ...Object.keys(got)])) {
    if (!(k in got)) out.push(`${k}: not drawn`);
    else if (!(k in want)) out.push(`${k}: not in the record`);
    else {
      const a = JSON.parse(json(got[k]));
      for (const part of ['drawn', 'changed', 'log']) {
        if (json(a[part]) !== json(want[k][part])) out.push(`${k}: ${part} differs: ${json(a[part]).slice(0, 240)} — the record: ${json(want[k][part]).slice(0, 240)}`);
      }
    }
    if (out.length >= 6) break;
  }
  return out;
}

/** The danger tone (or `other`) against the warning tone: the same props on the box and the body (style and the glyph aside) and the same focus events. */
function sameSpeechAsWarning(warning, other, hasGlyph) {
  const out = [];
  for (const c of NOTICE_CASES) {
    const w = warning[caseKey(c)];
    const d = other[caseKey(c)];
    for (const step of ['drawn', 'changed']) {
      const wBody = childList(w[step].children)[0];
      const kids = childList(d[step].children);
      const dBody = hasGlyph ? kids[1] : kids[0];
      if (json(omit(w[step].props, ['style'])) !== json(omit(d[step].props, ['style']))) out.push(`${caseKey(c)} (${step}): box props ${json(omit(d[step].props, ['style']))}`);
      if (!dBody || json(omit(wBody.props, ['style'])) !== json(omit(dBody.props, ['style'])) || json(wBody.children) !== json(dBody.children)) out.push(`${caseKey(c)} (${step}): body ${json(dBody && omit(dBody.props, ['style']))}, the warning tone's ${json(omit(wBody.props, ['style']))}`);
    }
    if (json(w.log) !== json(d.log)) out.push(`${caseKey(c)}: focus events ${json(d.log)}, the warning tone's ${json(w.log)}`);
    if (out.length >= 4) break;
  }
  return out;
}

/** ConfirmDetails closed, opened and closed again in every theme and language, each step asked of `rule`, which returns a problem or null. */
async function detailsSteps(p, rule) {
  const Details = await p.get(DETAILS_REL, 'ConfirmDetails');
  const out = [];
  for (const [listName, items] of Object.entries(ITEM_LISTS)) {
    for (const themeName of Object.keys(THEMES)) {
      for (const lang of ['en', 'es']) {
        const theme = THEMES[themeName];
        const steps = RT.session({ theme, lang }, (s) => {
          const closed = s.mount(h(Details, { items, theme, look: LOOK }));
          const open = s.press();
          const closedAgain = s.press();
          return { closed, open, closedAgain };
        });
        let problem;
        try {
          problem = rule({ ...steps, theme, themeName, lang, items });
        } catch (e) {
          problem = `the rule could not read the drawing: ${e.message}`;
        }
        if (problem) out.push(`${listName} theme=${themeName} lang=${lang}: ${problem}`);
      }
    }
  }
  return out;
}

/** FeeTotalRow with each shortened figure, closed, pressed and pressed again, in every theme and language. */
async function feeSteps(p, rule) {
  const FeeRow = await p.get(FEE_ROW_REL, 'FeeTotalRow');
  const out = [];
  const cases = [
    { ...FEE_CASES.shortened, figure: '0.123457', exactText: '0.123456789012345678' },
    { ...FEE_CASES.shortenedWithSub, figure: '1234.57', exactText: '1234.567891' },
  ];
  for (const fee of cases) {
    for (const themeName of Object.keys(THEMES)) {
      for (const lang of ['en', 'es']) {
        const theme = THEMES[themeName];
        const { figure, exactText, ...props } = fee;
        void exactText;
        const steps = RT.session({ theme, lang }, (s) => {
          const closed = s.mount(h(FeeRow, { look: LOOK, theme, ...props }));
          const open = s.press();
          const closedAgain = s.press();
          return { closed, open, closedAgain };
        });
        let problem;
        try {
          problem = rule({ ...steps, fee, figure, theme, lang });
        } catch (e) {
          problem = `the rule could not read the drawing: ${e.message}`;
        }
        if (problem) out.push(`${fee.label} ${fee.feeOrTotal} theme=${themeName} lang=${lang}: ${problem}`);
      }
    }
  }
  return out.slice(0, 6);
}

/** ResultView in each state, theme and language: drawn, laid out, its timers run, then its button pressed. */
async function resultSteps(p, rule) {
  const Result = await p.get(RESULT_REL, 'ResultView');
  const out = [];
  for (const [name, state] of Object.entries(RESULT_STATES)) {
    for (const themeName of Object.keys(THEMES)) {
      for (const lang of ['en', 'es']) {
        const theme = THEMES[themeName];
        let calledName = null;
        const handlers = { onDone: () => (calledName = 'onDone'), onBack: () => (calledName = 'onBack') };
        const live = { ...state, ...Object.fromEntries(Object.keys(handlers).filter((k) => k in state).map((k) => [k, handlers[k]])) };
        const steps = RT.session({ theme, lang }, (s) => {
          const drawn = s.mount(h(Result, { state: live, theme }, ...(name === 'notKnown' ? [] : [SCREEN_PART])));
          s.layout();
          s.flush();
          const log = s.log.slice();
          s.press((x) => x.el === 'Pressable');
          return { drawn, log };
        });
        let problem;
        try {
          problem = rule({ name, state, ...steps, theme, lang, pressed: calledName });
        } catch (e) {
          problem = `the rule could not read the drawing: ${e.message}`;
        }
        if (problem) out.push(`${name} theme=${themeName} lang=${lang}: ${problem}`);
      }
    }
  }
  return out.slice(0, 6);
}

/** The property types a kind of ConfirmDetailItem may hold, as written: texts, flags and speech props. */
const ITEM_PROPERTY_TYPES = new Set(['string', 'string | null', 'boolean', 'DetailRowSpoken', "'muted' | 'text'"]);

/** Rule detailsData on the source: the item kinds hold only data, and the piece takes only items, theme and look. */
function detailsTypeProblems(q) {
  const sf = q.parse(DETAILS_REL);
  const out = [];
  const alias = sf.statements.find((st) => ts.isTypeAliasDeclaration(st) && st.name.text === 'ConfirmDetailItem');
  if (!alias) return ['ConfirmDetailItem is not a type alias of the file'];
  const members = ts.isUnionTypeNode(alias.type) ? alias.type.types : [alias.type];
  for (const m of members) {
    if (!ts.isTypeLiteralNode(m)) {
      out.push(`a kind that is not written out: ${m.getText(sf)}`);
      continue;
    }
    let kind = null;
    for (const member of m.members) {
      if (!ts.isPropertySignature(member) || !member.type) {
        out.push(`a member that is not a plain property: ${member.getText(sf)}`);
        continue;
      }
      const name = member.name.getText(sf);
      const type = member.type.getText(sf);
      if (name === 'kind') {
        if (!ts.isLiteralTypeNode(member.type) || !ts.isStringLiteral(member.type.literal)) out.push(`a kind that is not a string literal: ${type}`);
        else kind = member.type.literal.text;
      } else if (!ITEM_PROPERTY_TYPES.has(type)) out.push(`the kind ${kind ?? '?'} holds ${name}: ${type}`);
    }
    if (kind === null) out.push(`a kind without its name: ${m.getText(sf).slice(0, 80)}`);
  }
  const props = sf.statements.find((st) => ts.isTypeAliasDeclaration(st) && st.name.text === 'ConfirmDetailsProps');
  const propTypes = props && ts.isTypeLiteralNode(props.type) ? props.type.members.map((mm) => `${mm.name.getText(sf)}: ${mm.type ? mm.type.getText(sf) : '?'}`) : null;
  const wantProps = ['items: readonly ConfirmDetailItem[]', 'theme: Theme', 'look: DetailRowLook'];
  if (json(propTypes) !== json(wantProps)) out.push(`ConfirmDetailsProps is ${json(propTypes)}`);
  const fn = sf.statements.find((st) => ts.isFunctionDeclaration(st) && st.name?.text === 'ConfirmDetails');
  const param = fn?.parameters[0];
  const names = param && ts.isObjectBindingPattern(param.name) ? param.name.elements.map((e) => e.name.getText(sf)) : null;
  if (json(names) !== json(['items', 'theme', 'look']) || param.type?.getText(sf) !== 'ConfirmDetailsProps') out.push(`the piece takes ${param ? param.getText(sf) : 'nothing'}`);
  return out;
}

/** The pieces that warn or ask, and the controls, that may never be handed to the disclosure, by name. */
const SLOT_W = ['Notice', 'WarningBox', 'ConsentSwitchRow', 'SimulationOverride', 'RiskWarnings', 'BalanceChangePreview', 'SpendingPolicyNotice', 'ImportedKeyNotice', 'Switch', 'Pressable', 'Button'];
/** What ConfirmDetails.tsx may import. */
const DETAILS_IMPORTS = ['react', 'react-native', 'src/theme.ts', 'src/i18n/useI18n.ts', 'src/theme-tokens.ts', 'src/ui/DetailRow.tsx'];

/** Rule detailsSites: every place that draws ConfirmDetails, and the piece's own imports. */
function detailsSiteProblems(q) {
  const out = [];
  for (const i of q.imports(DETAILS_REL)) {
    const target = i.module.startsWith('.') ? q.resolveModule(DETAILS_REL, i.module) : i.module;
    if (!DETAILS_IMPORTS.includes(target)) out.push(`${DETAILS_REL} imports ${i.imported} from ${target ?? i.module}`);
  }
  for (const rel of q.scanTree('src')) {
    if (rel === DETAILS_REL || !rel.endsWith('.tsx')) continue;
    const locals = new Set(q.imports(rel).filter((i) => !i.typeOnly && i.imported === 'ConfirmDetails' && q.resolveModule(rel, i.module) === DETAILS_REL).map((i) => i.local));
    for (const i of q.imports(rel)) {
      if (!i.typeOnly && i.imported === 'ConfirmDetails' && i.local !== 'ConfirmDetails') out.push(`${rel}:${i.line} imports ConfirmDetails as ${i.local}, which this rule would not see`);
    }
    if (locals.size === 0) continue;
    const sf = q.parse(rel);
    const visit = (n) => {
      const opening = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
      if (opening && locals.has(opening.tagName.getText(sf))) {
        const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
        if (ts.isJsxElement(n) && n.children.some((c) => !(ts.isJsxText(c) && c.text.trim() === ''))) out.push(`${rel}:${line} gives ConfirmDetails children`);
        for (const a of opening.attributes.properties) {
          if (ts.isJsxSpreadAttribute(a)) {
            out.push(`${rel}:${line} spreads ${a.expression.getText(sf)} on ConfirmDetails`);
            continue;
          }
          const walk = (x) => {
            if (ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x) || ts.isJsxFragment(x)) out.push(`${rel}:${line} gives ConfirmDetails an element in ${a.name.getText(sf)}`);
            else if (ts.isIdentifier(x) && SLOT_W.includes(x.text)) out.push(`${rel}:${line} names ${x.text} in ${a.name.getText(sf)}`);
            ts.forEachChild(x, walk);
          };
          if (a.initializer) walk(a.initializer);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}

/** The probe the type checker reads: plain items are accepted, an element as an item or as a child is refused. */
const PROBE_REL = 'src/screens/confirm-details-type-probe.tsx';
const PROBE = `import { ConfirmDetails } from '../ui/ConfirmDetails';
import { Notice } from '../ui/Notice';
import { detailRowLooks } from '../ui/detail-row-looks';
import { lightTheme } from '../theme-palette';
export const accepted = <ConfirmDetails items={[{ kind: 'row', label: 'Nonce', value: '7' }, { kind: 'line', text: 'Gas: 21000' }, { kind: 'heading', text: 'What this sends' }, { kind: 'line', text: 'Supply 1 USDC', selectable: true, tone: 'text' }, { kind: 'line', text: 'Worst case', tone: 'muted' }]} theme={lightTheme} look={detailRowLooks.plain} />;
export const elementAsHeading = <ConfirmDetails items={[{ kind: 'heading', text: <Notice tone="danger">Funds may be lost.</Notice> }]} theme={lightTheme} look={detailRowLooks.plain} />;
export const warningTone = <ConfirmDetails items={[{ kind: 'line', text: 'Funds may be lost.', tone: 'danger' }]} theme={lightTheme} look={detailRowLooks.plain} />;
export const elementAsItem = <ConfirmDetails items={[<Notice tone="danger">Funds may be lost.</Notice>]} theme={lightTheme} look={detailRowLooks.plain} />;
export const elementAsChild = <ConfirmDetails items={[]} theme={lightTheme} look={detailRowLooks.plain}><Notice tone="warning">Check the address.</Notice></ConfirmDetails>;
`;
let TYPE_OPTIONS = null;
/** Rule detailsTypes: the probe compiled with the app's compiler options against the tree `q`. */
function typeProbeProblems(q) {
  if (TYPE_OPTIONS === null) {
    const parsed = ts.getParsedCommandLineOfConfigFile(join(APP_ROOT, 'tsconfig.json'), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, ' ')); } });
    TYPE_OPTIONS = { ...parsed.options, noEmit: true };
  }
  const probeAbs = join(APP_ROOT, PROBE_REL);
  const host = ts.createCompilerHost(TYPE_OPTIONS);
  const srcPrefix = join(APP_ROOT, 'src') + '/';
  const fromTree = (abs) => {
    if (abs === probeAbs) return PROBE;
    if (abs.startsWith(srcPrefix)) {
      const rel = abs.slice(APP_ROOT.length + 1);
      return q.exists(rel) ? q.text(rel) : undefined;
    }
    return undefined;
  };
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.fileExists = (f) => (fromTree(f) !== undefined ? true : fileExists(f));
  host.readFile = (f) => fromTree(f) ?? readFile(f);
  host.getSourceFile = (f, lang, onError, create) => {
    const text = fromTree(f);
    return text !== undefined ? ts.createSourceFile(f, text, lang, true) : getSourceFile(f, lang, onError, create);
  };
  const program = ts.createProgram({ rootNames: [probeAbs], options: TYPE_OPTIONS, host });
  const sf = program.getSourceFile(probeAbs);
  const diagnostics = program.getSemanticDiagnostics(sf).concat(program.getSyntacticDiagnostics(sf));
  const errorLines = new Set(diagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error && d.start !== undefined).map((d) => sf.getLineAndCharacterOfPosition(d.start).line + 1));
  const lineOf = (name) => PROBE.split('\n').findIndex((l) => l.startsWith(`export const ${name} `)) + 1;
  const out = [];
  if (errorLines.has(lineOf('accepted')) || [1, 2, 3, 4].some((l) => errorLines.has(l))) out.push(`plain items are refused: ${diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')).join(' | ').slice(0, 300)}`);
  if (!errorLines.has(lineOf('elementAsItem'))) out.push('an element given as an item compiles');
  if (!errorLines.has(lineOf('elementAsHeading'))) out.push('an element given as a heading\'s text compiles');
  if (!errorLines.has(lineOf('warningTone'))) out.push('a folded line in a tone other than muted or text compiles');
  if (!errorLines.has(lineOf('elementAsChild'))) out.push('an element given as a child compiles');
  return out;
}

/** The differences between two records of the pieces, each { kind, line }. */
function differences(before, now) {
  const out = [];
  for (const k of Object.keys(before)) if (!(k in now)) out.push({ kind: 'gone', line: `${k}: in the record, no longer drawn` });
  for (const k of Object.keys(now)) {
    if (!(k in before)) out.push({ kind: 'added', line: `${k}: new, not in the record` });
    else if (json(before[k]) !== json(now[k])) out.push({ kind: 'changed', line: `${k}: draws or lives differently: ${json(now[k]).slice(0, 200)} — the record: ${json(before[k]).slice(0, 200)}` });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The mutants
// ---------------------------------------------------------------------------

/**
 * Each mutant: an id, what it breaks, the rules that must fail on it, and its
 * edits ([file, from, to], each anchor found exactly once) or files it adds.
 * A mutant marked typeOnly changes only types, which compile to nothing: it
 * must still change the source outside its comments.
 */
const MUTANTS = [
  { id: 'figure-rounds-down', what: 'the amount rule rounds down', rules: [RULE.table, RULE.property],
    edits: [[FIGURE_REL, 'const roundedUp = (feeOrTotal / unit + 1n) * unit;', 'const roundedUp = (feeOrTotal / unit) * unit;']] },
  { id: 'figure-fifth-digit', what: 'the amount rule rounds at the fifth significant digit', rules: [RULE.table],
    edits: [[FIGURE_REL, 'export const FEE_OR_TOTAL_SIGNIFICANT_DIGITS = 6;', 'export const FEE_OR_TOTAL_SIGNIFICANT_DIGITS = 5;']] },
  { id: 'figure-seventh-digit', what: 'the amount rule rounds at the seventh significant digit', rules: [RULE.table, RULE.property],
    edits: [[FIGURE_REL, 'export const FEE_OR_TOTAL_SIGNIFICANT_DIGITS = 6;', 'export const FEE_OR_TOTAL_SIGNIFICANT_DIGITS = 7;']] },
  { id: 'figure-drops-mark', what: 'a shortened figure written without "≤ "', rules: [RULE.table, RULE.property],
    edits: [[FIGURE_REL, 'return { figure, shown: `${AT_MOST_MARK}${figure}`, exact, shortened: true };', 'return { figure, shown: figure, exact, shortened: true };']] },
  { id: 'figure-mark-on-exact', what: 'an exact figure written with "≤ "', rules: [RULE.table, RULE.property],
    edits: [[FIGURE_REL, 'if (dropped <= 0) return { figure: exact, shown: exact, exact, shortened: false };', 'if (dropped <= 0) return { figure: exact, shown: `${AT_MOST_MARK}${exact}`, exact, shortened: false };']] },
  { id: 'figure-floating-point', what: 'the rounding done in floating point', rules: [RULE.table, RULE.property, RULE.noFloat],
    edits: [[FIGURE_REL, 'const roundedUp = (feeOrTotal / unit + 1n) * unit;', 'const roundedUp = BigInt(Math.ceil(Number(feeOrTotal) / Number(unit))) * unit;']] },
  { id: 'figure-shortens-six-digits', what: 'a figure of exactly six significant digits shortened', rules: [RULE.table],
    edits: [[FIGURE_REL, 'if (dropped <= 0) return', 'if (dropped < 0) return'], [FIGURE_REL, 'if (feeOrTotal % unit === 0n)', 'if (dropped > 0 && feeOrTotal % unit === 0n)']] },
  { id: 'figure-rounds-to-nearest', what: 'the amount rule rounds to the nearest figure', rules: [RULE.table, RULE.property],
    edits: [[FIGURE_REL, 'const roundedUp = (feeOrTotal / unit + 1n) * unit;', 'const roundedUp = ((feeOrTotal + unit / 2n) / unit) * unit;']] },
  { id: 'figure-accepts-negative', what: 'a negative figure accepted', rules: [RULE.refusals],
    edits: [[FIGURE_REL, "  if (feeOrTotal < 0n) throw new RangeError('A fee or total cannot be negative');\n", '']] },
  { id: 'warning-box-changed', what: 'WarningBox\'s line height changed', rules: [RULE.warningBoxFile, RULE.warningBox],
    edits: [[WARNING_BOX_REL, 'lineHeight: 20,', 'lineHeight: 21,']] },
  { id: 'notice-danger-in-warning-colours', what: 'the danger tone drawn with the warning\'s colours', rules: [RULE.noticeDangerLook],
    edits: [[NOTICE_REL, "      return { fill: theme.dangerSurface, border: theme.danger, text: theme.text };", "      return { fill: theme.warningSurface, border: theme.warningBorder, text: theme.warningText };"]] },
  { id: 'notice-info-spoken-as-warning', what: 'the info tone spoken as a warning', rules: [RULE.noticeInfoSpeech],
    edits: [[NOTICE_REL, "const spokenAsWarning = speechAsked && tone !== 'info';", 'const spokenAsWarning = speechAsked;']] },
  { id: 'notice-warning-without-prefix', what: 'a warning without its speech prefix inside the context', rules: [RULE.noticeWarning],
    edits: [[NOTICE_REL, "const spokenAsWarning = speechAsked && tone !== 'info';", "const spokenAsWarning = speechAsked && tone === 'danger';"]] },
  { id: 'notice-no-refocus', what: 'Notice\'s focus not moved again when the text changes (its announce path alone)', rules: [RULE.noticeWarning],
    edits: [[NOTICE_REL, "focus.current?.textChanged(announce ? (spoken ?? '') : null);", "focus.current?.textChanged(announce ? '' : null);"]] },
  { id: 'notice-no-cancel', what: 'Notice\'s pending focus not cancelled on unmount (its announce path alone)', rules: [RULE.noticeWarning],
    edits: [[NOTICE_REL, '      controller.dispose();\n', '']] },
  { id: 'notice-danger-not-announced', what: 'the danger tone not announced (no live region, no focus)', rules: [RULE.noticeDangerSpeech],
    edits: [[NOTICE_REL, '      <View ref={ref} {...boxProps} style={[styles.box, styles.dangerBox,', '      <View ref={ref} style={[styles.box, styles.dangerBox,']] },
  { id: 'notice-info-border', what: 'the info tone drawn with the hairline border colour', rules: [RULE.noticeInfoLook],
    edits: [[NOTICE_REL, 'return { fill: theme.card, border: theme.controlBorder, text: theme.text };', 'return { fill: theme.card, border: theme.border, text: theme.text };']] },
  { id: 'notice-glyph-spoken', what: 'the danger glyph left to a screen reader', rules: [RULE.noticeGlyph],
    edits: [[NOTICE_REL, '<Text accessibilityElementsHidden importantForAccessibility="no" style={[styles.text, { color: theme.danger }]}>', '<Text style={[styles.text, { color: theme.danger }]}>']] },
  { id: 'summary-muted', what: 'the summary in the muted colour', rules: [RULE.summary],
    edits: [[SUMMARY_REL, '<Text {...spoken} style={[styles.summary, { color: theme.text }]}>', '<Text {...spoken} style={[styles.summary, { color: theme.textMuted }]}>']] },
  { id: 'summary-colour-literal', what: 'a colour literal in a piece', rules: [RULE.hygiene],
    edits: [[SUMMARY_REL, '<Text {...spoken} style={[styles.summary, { color: theme.text }]}>', "<Text {...spoken} style={[styles.summary, { color: '#16181d' }]}>"]] },
  { id: 'details-open-at-first', what: 'the disclosure open at first', rules: [RULE.detailsClosed],
    edits: [[DETAILS_REL, 'const [open, setOpen] = useState(false);', 'const [open, setOpen] = useState(true);']] },
  { id: 'details-no-expanded-state', what: 'the disclosure without its expanded state for a screen reader', rules: [RULE.detailsControl],
    edits: [[DETAILS_REL, '        accessibilityState={{ expanded: open }}\n', '']] },
  { id: 'details-small-target', what: 'the disclosure\'s target 44 dp high', rules: [RULE.detailsTarget],
    edits: [[DETAILS_REL, '    minHeight: 48,', '    minHeight: 44,']] },
  { id: 'details-arrow-spoken', what: 'the disclosure\'s arrow left to a screen reader', rules: [RULE.detailsArrow],
    edits: [[DETAILS_REL, '<Text accessibilityElementsHidden importantForAccessibility="no" style={[styles.controlText, { color: theme.accent }]}>', '<Text style={[styles.controlText, { color: theme.accent }]}>']] },
  { id: 'details-line-in-text-colour', what: 'a folded line drawn in the text colour', rules: [RULE.detailsOpen],
    edits: [[DETAILS_REL, "style={[styles.line, { color: item.tone === 'text' ? theme.text : theme.textMuted }]}", 'style={[styles.line, { color: theme.text }]}']] },
  { id: 'details-tone-ignored', what: 'a folded line whose tone is "text" drawn muted', rules: [RULE.detailsOpen],
    edits: [[DETAILS_REL, "style={[styles.line, { color: item.tone === 'text' ? theme.text : theme.textMuted }]}", 'style={[styles.line, { color: theme.textMuted }]}']] },
  { id: 'details-selectable-ignored', what: 'a folded line that asks to be selectable drawn without it', rules: [RULE.detailsOpen],
    edits: [[DETAILS_REL, '          {...(item.selectable === true ? { selectable: true } : {})}\n', '']] },
  { id: 'details-heading-without-role', what: 'a folded heading drawn without the header role', rules: [RULE.detailsOpen],
    edits: [[DETAILS_REL, '<Text key={i} accessibilityRole="header" {...item.spoken} style={[styles.heading,', '<Text key={i} {...item.spoken} style={[styles.heading,']] },
  { id: 'details-heading-with-element', what: 'the heading kind carrying an element', rules: [RULE.detailsData], typeOnly: true,
    edits: [[DETAILS_REL, "      readonly kind: 'heading';\n      readonly text: string;\n", "      readonly kind: 'heading';\n      readonly text: string;\n      readonly icon?: React.ReactNode;\n"]] },
  { id: 'details-heading-text-element', what: 'a heading\'s text typed to take an element', rules: [RULE.detailsData, RULE.detailsTypes], typeOnly: true,
    edits: [[DETAILS_REL, "import { useState } from 'react';", "import { useState, type ReactElement } from 'react';"],
      [DETAILS_REL, "      readonly kind: 'heading';\n      readonly text: string;\n", "      readonly kind: 'heading';\n      readonly text: string | ReactElement;\n"]] },
  { id: 'details-tone-widened', what: 'a folded line allowed a warning tone', rules: [RULE.detailsData, RULE.detailsTypes], typeOnly: true,
    edits: [[DETAILS_REL, "      readonly tone?: 'muted' | 'text';", "      readonly tone?: 'muted' | 'text' | 'danger';"]] },
  { id: 'details-kind-with-element', what: 'a kind of folded line that carries an element', rules: [RULE.detailsData], typeOnly: true,
    edits: [[DETAILS_REL, "      readonly kind: 'line';\n      readonly text: string;\n", "      readonly kind: 'line';\n      readonly text: string;\n      readonly icon?: React.ReactNode;\n"]] },
  { id: 'details-draws-children', what: 'the disclosure drawing children it is given', rules: [RULE.detailsData],
    edits: [[DETAILS_REL, 'export function ConfirmDetails({ items, theme, look }: ConfirmDetailsProps) {', 'export function ConfirmDetails({ items, theme, look, children }: ConfirmDetailsProps & { children?: React.ReactNode }) {'],
      [DETAILS_REL, '      {open ? items.map((item, i) => detailItem(item, i, theme, look)) : null}', '      {children}\n      {open ? items.map((item, i) => detailItem(item, i, theme, look)) : null}']] },
  { id: 'details-site-with-notice', what: 'a screen that hands a notice to the disclosure', rules: [RULE.detailsSites],
    adds: { 'src/screens/confirm-details-site-probe.tsx': "import { ConfirmDetails } from '../ui/ConfirmDetails';\nimport { Notice } from '../ui/Notice';\nimport { detailRowLooks } from '../ui/detail-row-looks';\nimport { lightTheme } from '../theme-palette';\nconst folded = [{ kind: 'line' as const, text: 'Gas: 21000' }];\nexport function Probe() {\n  return <ConfirmDetails items={[...folded, { kind: 'line', text: String(<Notice tone=\"danger\">Funds may be lost.</Notice>) }]} theme={lightTheme} look={detailRowLooks.plain} />;\n}\n" } },
  { id: 'details-imports-notice', what: 'the disclosure\'s file importing the notice', rules: [RULE.detailsSites],
    edits: [[DETAILS_REL, "import { DetailRow, type DetailRowLook, type DetailRowSpoken } from './DetailRow';", "import { DetailRow, type DetailRowLook, type DetailRowSpoken } from './DetailRow';\nimport { Notice } from './Notice';\nvoid Notice;"]] },
  { id: 'details-type-takes-elements', what: 'the disclosure\'s items typed to take an element', rules: [RULE.detailsTypes], typeOnly: true,
    edits: [[DETAILS_REL, "import { useState } from 'react';", "import { useState, type ReactElement } from 'react';"],
      [DETAILS_REL, '  items: readonly ConfirmDetailItem[];', '  items: readonly (ConfirmDetailItem | ReactElement)[];']] },
  { id: 'fee-not-spoken-at-most', what: 'a shortened fee spoken as its figure alone, without "at most"', rules: [RULE.feeShortened],
    edits: [[FEE_ROW_REL, 'accessibilityLabel={exactShown ? `${atMost}. ${exactLine}` : atMost}', 'accessibilityLabel={exactShown ? `${atMost}. ${exactLine}` : `${figure.figure} ${symbol}`}']] },
  { id: 'fee-exact-shown-at-first', what: 'the exact line shown before the press', rules: [RULE.feeShortened],
    edits: [[FEE_ROW_REL, 'const [exactShown, setExactShown] = useState(false);', 'const [exactShown, setExactShown] = useState(true);']] },
  { id: 'fee-no-live-region', what: 'the shortened figure without its live region', rules: [RULE.feeShortened],
    edits: [[FEE_ROW_REL, '        accessibilityLiveRegion="polite"\n', '']] },
  { id: 'fee-shows-exact-figure', what: 'the shortened row showing the exact figure as its value', rules: [RULE.feeShortened],
    edits: [[FEE_ROW_REL, '<Text style={[look.value, { color: theme.text }]}>{`${figure.shown} ${symbol}`}</Text>', '<Text style={[look.value, { color: theme.text }]}>{`${figure.exact} ${symbol}`}</Text>']] },
  { id: 'fee-name-without-exact', what: 'the expanded button\'s name without the exact line', rules: [RULE.feeOpen],
    edits: [[FEE_ROW_REL, 'accessibilityLabel={exactShown ? `${atMost}. ${exactLine}` : atMost}', 'accessibilityLabel={atMost}']] },
  { id: 'fee-exact-row-differs', what: 'an exact fee drawn with a label of its own instead of as DetailRow draws it', rules: [RULE.feeExact],
    edits: [[FEE_ROW_REL, '<DetailRow look={look} theme={theme} label={label} value=', '<DetailRow look={look} theme={theme} label={`${label}:`} value=']] },
  { id: 'fee-sub-before-button', what: 'the fiat line drawn before the shortened figure', rules: [RULE.feeSub],
    edits: [[FEE_ROW_REL, '      {sub ? <Text style={[look.sub, { color: theme.textMuted }]}>{sub}</Text> : null}\n', ''],
      [FEE_ROW_REL, '      <Pressable\n', '      {sub ? <Text style={[look.sub, { color: theme.textMuted }]}>{sub}</Text> : null}\n      <Pressable\n']] },
  { id: 'result-another-states-words', what: 'a ResultView state drawn with another state\'s words (the title where the outcome line goes)', rules: [RULE.resultWords],
    edits: [[RESULT_REL, '<Text style={[styles.line, { color: theme.text }]}>{state.outcome}</Text>', '<Text style={[styles.line, { color: theme.text }]}>{state.title}</Text>']] },
  { id: 'result-not-known-send-button', what: 'the not-known state offering a button that sends', rules: [RULE.resultButtons],
    edits: [[RESULT_REL, '        <Button title={t(\'send.back\')} variant="secondary" onPress={state.onBack} />\n', '        <Button title={t(\'send.back\')} variant="secondary" onPress={state.onBack} />\n        <Button title={t(\'send.done\')} onPress={state.onBack} />\n']] },
  { id: 'result-reverted-in-warning-tone', what: 'a reverted send drawn in the warning tone', rules: [RULE.resultTone],
    edits: [[RESULT_REL, '<Notice tone="danger" announce>', '<Notice tone="warning" announce>']] },
  { id: 'result-done-calls-nothing', what: 'the Done button not calling onDone', rules: [RULE.resultButtons],
    edits: [[RESULT_REL, '<Button title={t(\'send.done\')} onPress={state.onDone} />', '<Button title={t(\'send.done\')} onPress={() => undefined} />']] },
  { id: 'result-not-known-draws-screen-part', what: 'the not-known state drawing what the screen gives', rules: [RULE.resultNotKnown],
    edits: [[RESULT_REL, '        <Button title={t(\'send.back\')} variant="secondary" onPress={state.onBack} />\n', '        {props.children}\n        <Button title={t(\'send.back\')} variant="secondary" onPress={state.onBack} />\n']] },
  { id: 'piece-changed-from-record', what: 'a piece drawing differently from the record (the summary\'s weight)', rules: [RULE.record],
    edits: [[SUMMARY_REL, 'fontWeight: typeScale.bodyStrong.fontWeight,', "fontWeight: '700',"]] },
];

/** The compiled code of a source text, comments left out, to tell whether a mutant changes code. */
const compiled = (rel, text) => ts.transpileModule(text, { fileName: rel, compilerOptions: { removeComments: true, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;

/** A source text printed without its comments, to tell whether a mutant that changes only types changes anything. */
const withoutComments = (rel, text) => ts.createPrinter({ removeComments: true }).printFile(ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX));

/** The tree `q` with mutant `m` planted: { tree } or { error } (an anchor not found exactly once, or no compiled code changed). */
function plant(q, m) {
  const overlay = {};
  for (const [rel, from, to] of m.edits ?? []) {
    const text = overlay[rel] ?? q.text(rel);
    const times = text.split(from).length - 1;
    if (times !== 1) return { error: `mutant could not be built: the anchor is found ${times} times in ${rel}: ${from}` };
    overlay[rel] = text.replace(from, to);
  }
  for (const [rel, text] of Object.entries(overlay)) {
    const same = m.typeOnly ? withoutComments(rel, text) === withoutComments(rel, q.text(rel)) : compiled(rel, text) === compiled(rel, q.text(rel));
    if (same) return { error: `mutant could not be built: it changes no ${m.typeOnly ? 'code or type' : 'compiled code'} of ${rel}` };
  }
  for (const [rel, text] of Object.entries(m.adds ?? {})) {
    if (q.exists(rel)) return { error: `mutant could not be built: ${rel} exists already` };
    overlay[rel] = text;
  }
  return { tree: q.withOverlay(overlay) };
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
const KNOWN_FLAGS = ['--mutant', '--list-mutants', '--update-record', '--accept-rendering-changes', '--accept-cases-added-or-gone', '--record-warning-box'];
for (const a of argv) {
  if (a.startsWith('--') && !KNOWN_FLAGS.includes(a)) {
    console.log(`check-confirm-pieces: unknown flag ${a}; nothing was read or written`);
    process.exit(1);
  }
}

if (argv.includes('--list-mutants')) {
  for (const m of MUTANTS) console.log(json({ id: m.id, what: m.what, rules: m.rules }));
  process.exit(0);
}

if (argv.includes('--record-warning-box')) {
  const text = appSource.text(WARNING_BOX_REL);
  if (sha256(text) !== WARNING_BOX_BASE.sha256) {
    console.log(`check-confirm-pieces: ${WARNING_BOX_REL} is not the file of commit ${WARNING_BOX_BASE.commit} (SHA-256 ${sha256(text)}); nothing written`);
    process.exit(1);
  }
  const cases = JSON.parse(json(await warningBoxLives(piecesOf(appSource))));
  writeFileSync(WARNING_BOX_RECORD_FILE, `${JSON.stringify({ source: { file: WARNING_BOX_REL, commit: WARNING_BOX_BASE.commit, sha256: WARNING_BOX_BASE.sha256 }, cases }, null, 1)}\n`);
  console.log(`check-confirm-pieces: recorded ${Object.keys(cases).length} cases of WarningBox into ${WARNING_BOX_RECORD_FILE}`);
  process.exit(0);
}

if (argv.includes('--update-record')) {
  const now = await piecesRecord(piecesOf(appSource));
  const before = existsSync(PIECES_RECORD_FILE) ? JSON.parse(readFileSync(PIECES_RECORD_FILE, 'utf8')) : {};
  const diffs = differences(before, now);
  for (const d of diffs) console.log(`  ${d.line}`);
  const refused = diffs.filter((d) => (d.kind === 'changed' && !argv.includes('--accept-rendering-changes')) ||
    ((d.kind === 'added' || d.kind === 'gone') && !argv.includes('--accept-cases-added-or-gone')));
  if (refused.length > 0) {
    console.log(`check-confirm-pieces: ${refused.length} difference(s) need a flag (--accept-rendering-changes for a case that differs, --accept-cases-added-or-gone for a case added or gone); nothing written`);
    process.exit(1);
  }
  writeFileSync(PIECES_RECORD_FILE, `${JSON.stringify(now, null, 1)}\n`);
  console.log(`check-confirm-pieces: ${diffs.length} difference(s); wrote ${Object.keys(now).length} cases into ${PIECES_RECORD_FILE}`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

const mutantAt = argv.indexOf('--mutant');
const MUTANT = mutantAt >= 0 ? MUTANTS.find((m) => m.id === argv[mutantAt + 1]) : null;
if (mutantAt >= 0 && !MUTANT) {
  console.log(`check-confirm-pieces: no mutant ${argv[mutantAt + 1]} (see --list-mutants)`);
  process.exit(1);
}
let TREE = appSource;
if (MUTANT) {
  const planted = plant(appSource, MUTANT);
  console.log(`check-confirm-pieces: RUN WITH THE MUTANT ${MUTANT.id} (${MUTANT.what}); it must fail: ${MUTANT.rules.join(' | ')}`);
  if (planted.error) check(`the mutant ${MUTANT.id} is planted`, false, planted.error);
  else TREE = planted.tree;
}

console.log('check-confirm-pieces: the stand-in React');
{
  const { useState, useEffect, useRef } = RT.react;
  const seenLog = [];
  function Child({ n }) {
    useEffect(() => {
      seenLog.push(`child effect ${n}`);
      return () => seenLog.push(`child cleanup ${n}`);
    }, [n]);
    return h(RN.Text, null, `n=${n}`);
  }
  function Parent({ n }) {
    const [count, setCount] = useState(0);
    const ref = useRef({ renders: 0 });
    ref.current.renders += 1;
    useEffect(() => {
      seenLog.push(`parent effect ${n}`);
      return () => seenLog.push(`parent cleanup ${n}`);
    }, [n]);
    return h(RN.Pressable, { onPress: () => setCount((c) => c + 1) }, h(Child, { n }), h(RN.Text, null, `count=${count} renders=${ref.current.renders}`));
  }
  const result = RT.session({ theme: THEME }, (s) => {
    const a = s.mount(h(Parent, { n: 1 }));
    const b = s.press();
    const c = s.update(h(Parent, { n: 2 }));
    s.unmount();
    return [a, b, c].map(textsOf);
  });
  check('the stand-in React keeps state and refs between renders, runs an effect again only when its dependencies change (its old cleanup first, children\'s effects before their parent\'s), and runs every cleanup on unmount',
    json(result) === json([['n=1', 'count=0 renders=1'], ['n=1', 'count=1 renders=2'], ['n=2', 'count=1 renders=3']]) &&
      json(seenLog) === json(['child effect 1', 'parent effect 1', 'child cleanup 1', 'parent cleanup 1', 'child effect 2', 'parent effect 2', 'parent cleanup 2', 'child cleanup 2']),
    `${json(result)} ${json(seenLog)}`);
  const timers = RT.session({ theme: THEME }, (s) => {
    setTimeout(() => undefined, 250);
    const id = setTimeout(() => undefined, 10);
    clearTimeout(id);
    s.flush();
    return s.log.slice();
  });
  check('…and records the timers a piece sets and clears, running them only when asked, and restores the real timers after a session',
    json(timers) === json([['timer set', 't1', 250], ['timer set', 't2', 10], ['timer cleared', 't2'], ['timer runs', 't1']]) && typeof setTimeout(() => undefined, 0) !== 'number',
    json(timers));
}

console.log('');
console.log('check-confirm-pieces: the rules');
const PIECES = piecesOf(TREE);
for (const [name, rule] of RULES) {
  let problems;
  try {
    problems = await rule(PIECES);
  } catch (e) {
    problems = [`the rule threw: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : e}`];
  }
  check(name, problems.length === 0, problems.slice(0, 5).join('\n      '));
}

if (!MUTANT) {
  console.log('');
  console.log(`check-confirm-pieces: the mutants (${MUTANTS.length}), each caught only when every rule it names fails on it`);
  const names = new Set(RULES.map(([n]) => n));
  const shown = new Set(MUTANTS.flatMap((m) => m.rules));
  const unshown = [...names].filter((n) => !shown.has(n) && n !== RULE.strings);
  check('every rule but the pin of the new entries\' texts is named by at least one mutant, and every mutant names rules that exist',
    unshown.length === 0 && MUTANTS.every((m) => m.rules.every((r) => names.has(r))), unshown.join(' | '));
  const ruleOf = new Map(RULES);
  for (const m of MUTANTS) {
    const planted = plant(appSource, m);
    if (planted.error) {
      check(`…mutant caught: ${m.what} (${m.id})`, false, planted.error);
      continue;
    }
    const p = piecesOf(planted.tree);
    const held = [];
    for (const r of m.rules) {
      let problems;
      try {
        problems = await ruleOf.get(r)(p);
      } catch (e) {
        problems = [`threw: ${e.message}`];
      }
      if (problems.length === 0) held.push(r);
    }
    check(`…mutant caught: ${m.what} (${m.id}), failing: ${m.rules.map((r) => `"${r.slice(0, 60)}…"`).join(', ')}`, held.length === 0,
      `these rules still hold on it: ${held.join(' | ')}`);
  }
}

console.log('');
console.log(`check-confirm-pieces: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
