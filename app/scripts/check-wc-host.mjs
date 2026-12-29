// Entirely OFFLINE: what the WalletConnect provider draws over every screen,
// held to a record taken from the tree before its drawing moved into
// src/components/WcSheetHost.tsx.
//
// The provider (src/wallet/WalletConnectContext.tsx) answers a connected
// app's requests. Around the app's screens it draws: the context's provider;
// a view that fills the window; inside it the screens, in a view that is
// hidden from a screen reader while a sheet is shown and that is always
// drawn, so the screens are never remounted by a request; the floating
// "Connected apps" notice unless a screen shows it inline; and then either
// the sent view (a transaction just sent for an app) or the approval sheet
// for the head of the queue. Nothing of that may change when the drawing
// moves into a component of its own, and nothing of how a request is
// answered.
//
// Node cannot render the provider: it calls React's hooks and imports the
// whole wallet. So this suite takes the provider's code from the file with
// ui-pieces-eval.mjs (see its header) and calls it as React would render it,
// with:
//
//   - React's hooks replaced by the helper's stand-ins (createHookStandIns):
//     each useState takes its value from the state being drawn, by the name
//     it is declared under; each useCallback is a recorder that records its
//     calls and runs nothing (except `labelFor`, the label lookup the sheet's
//     account line needs); effects are recorded, never run;
//   - every wallet module the provider imports replaced by a stand-in that
//     records each call (the list is below; an import that is on no list
//     makes the drawing fail, it is never guessed), with the few answers the
//     drawing depends on given by the state: the wallet's status and active
//     account, the lock, the chain, the delegation, the controller's snapshot
//     (queue head, busy key, notices) and the dApp names;
//   - the approval sheet and the sent view as stand-in elements (what they
//     draw is theirs and other suites check it), React Native's elements as
//     the helper's stand-ins, the speech helpers (src/a11y.ts) real.
//
// For each state that decides what is drawn (the STATES below) it reads:
//
//   1. the drawing: the element tree with every prop and key, each child in
//      its slot (an empty slot drawn as null, so a view that moves to another
//      slot, and would be mounted again, shows), styles flattened, components
//      of the app called in place;
//   2. what each function handed to an element calls when it is called with
//      stand-in arguments (the sheet's onApprove must reach the provider's
//      onApprove with the head of the queue and every argument, in order);
//   3. the calls made while the provider is drawn, in order: every hook by
//      name and every call into a stand-in, so a value computed at another
//      moment or from another value shows.
//
// Each must equal the record (fixtures/wc-host-before.json), state by state.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-wc-host.mjs
//
// The record was taken from the tree before the host existed with
//
//   node scripts/check-wc-host.mjs --record
//
// which refuses a tree that has src/components/WcSheetHost.tsx. A deliberate
// change to what the provider draws is accepted with
//
//   node scripts/check-wc-host.mjs --update-record
//
// which prints every difference, one line per state and kind, and writes the
// record only when every kind that differs is named by its flag:
//
//   --accept-drawing-changes      what a state draws
//   --accept-handler-changes      what a function handed to an element calls
//   --accept-render-call-changes  the calls made while the provider is drawn
//   --accept-states-added-or-gone a state added to the suite or taken out
//
// A state that cannot be drawn is never written. A flag that is not one of
// these is refused before anything is read. The suite's own checks of the
// command point it at a copy of the record through the environment variable
// CHECK_WC_HOST_RECORD_FILE.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import ts from 'typescript';
// The import rule is read through the namespace: `--record` runs on the tree before the rule existed.
import * as SQ from './source-query.mjs';
import { APP_ROOT, appSource } from './source-query.mjs';
import * as EVAL from './ui-pieces-eval.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'wc-host-before.json');
const RECORD_FILE_ENV = 'CHECK_WC_HOST_RECORD_FILE';
const DIR = join(HERE, `.mutants-wc-host-${process.pid}`);
process.on('exit', () => rmSync(DIR, { recursive: true, force: true }));
const json = (v) => JSON.stringify(v);
const React = createRequire(join(APP_ROOT, 'package.json'))('react');
let scratch = 0;

const PROVIDER_REL = 'src/wallet/WalletConnectContext.tsx';
const HOST_REL = 'src/components/WcSheetHost.tsx';
const NOTICE_REL = 'src/components/ConnectedAppsNotice.tsx';
/** A tree that has one of these is not recorded: the record is of the tree before the host existed. */
const HOST_FILES = [HOST_REL];

// ---------------------------------------------------------------------------
// The world the provider is drawn in
// ---------------------------------------------------------------------------

const EVM = 'eip155:1';
const A1 = `0x${'a1'.repeat(20)}`;
const A2 = `0x${'a2'.repeat(20)}`;
const SMART1 = `0x${'5a'.repeat(20)}`;
const SMART2 = `0x${'5b'.repeat(20)}`;
/** The wallet's accounts, as accountForEvmAddress finds them. */
const ACCOUNTS = [
  { index: 0, name: 'Account 1', evmAddress: A1 },
  { index: 1, name: 'Account 2', evmAddress: A2 },
];
const ACTIVE = {
  a1: { index: 0, name: 'Account 1', evmAddress: A1, watchOnly: false, imported: false },
  watch: { index: 900, name: 'Watched 1', evmAddress: A2, watchOnly: true, imported: false },
  imported: { index: 1000, name: 'Imported 1', evmAddress: A2, watchOnly: false, imported: true },
};
const DAPP_NAMES = { 'wc-topic-1': 'Scout', 'wc-topic-2': 'Vault app', 'browser:https://shop.example': 'shop.example' };

const proposal = (key) => ({ type: 'proposal', key, summary: { name: 'Scout', url: 'https://scout.example' }, event: { id: 7 }, identity: { status: 'verified' } });
const request = (key, { topic = 'wc-topic-1', address = A1, smart = null, kind = 'personal_sign' } = {}) => ({
  type: 'request', key, address, smart, chain: 'eip155:11155111', event: { id: 8, topic }, parsed: { kind }, identity: { status: 'verified' },
});
const smartBinding = (owner, address) => ({ chain: 'eip155:11155111', address, owner, accountIndex: owner === A1 ? 0 : 1, accountType: 'kernel-v3.3', factory: `0x${'fa'.repeat(20)}` });
const sentResult = (key) => ({ key, kind: 'eoa-transaction', dappName: 'Scout', network: 'eip155:11155111', txid: `0x${'7e'.repeat(32)}`, userOpHash: null, dappNotified: true });
const notice = (id, text) => ({ id, text });

/**
 * The states that decide what the provider draws. Each names its queue head,
 * the controller's busy key and outstanding answer, its notices, the wallet,
 * and the provider's own state (the sent view, the last dismissed notice, the
 * screens that show the notice inline).
 */
const STATES = [
  { name: 'no request' },
  { name: 'a session proposal at the head', head: () => proposal('p-1') },
  { name: 'a session proposal at the head, its approval running', head: () => proposal('p-1'), busy: 'p-1' },
  { name: 'a signing request of a regular account at the head, another request busy and an earlier answer running',
    head: () => request('r-1'), busy: 'r-other', answerOutstanding: true },
  { name: 'a signing request of a smart account whose owner is the active, upgraded account',
    head: () => request('r-2', { topic: 'wc-topic-2', address: SMART1, smart: smartBinding(A1, SMART1), kind: 'transaction' }), delegation: 'kernel' },
  { name: 'a signing request of a smart account whose owner is another account',
    head: () => request('r-3', { topic: 'wc-topic-2', address: SMART2, smart: smartBinding(A2, SMART2) }), delegation: 'kernel' },
  { name: 'a request from the in-app browser', head: () => request('r-4', { topic: 'browser:https://shop.example', kind: 'typed_data' }) },
  { name: 'the sent view, with a request waiting behind it', head: () => request('r-1'), sent: () => sentResult('r-0') },
  { name: 'the sent view alone', sent: () => sentResult('r-0') },
  { name: 'a notice floating over the screen', notices: [notice(3, 'Scout disconnected.')] },
  { name: 'a notice a screen shows inline (claimed)', notices: [notice(3, 'Scout disconnected.')], claims: 1 },
  { name: 'a notice already dismissed', notices: [notice(3, 'Scout disconnected.')], seen: 3 },
  { name: 'a newer notice than the one dismissed', notices: [notice(4, 'shop.example disconnected.'), notice(3, 'Scout disconnected.')], seen: 3 },
  { name: 'a notice held back while a proposal is at the head', notices: [notice(3, 'Scout disconnected.')], head: () => proposal('p-1') },
  { name: 'the app locked: the request held, the sent view kept', locked: true, head: () => request('r-1'), sent: () => sentResult('r-0'), notices: [notice(3, 'Scout disconnected.')] },
  { name: 'no wallet ready yet: nothing drawn over the screen', status: 'loading', head: () => request('r-1'), sent: () => sentResult('r-0') },
  { name: 'the wallet wiped while a sent view is held', status: 'no-wallet', sent: () => sentResult('r-0') },
  { name: 'a watch-only account active, a proposal at the head', active: 'watch', head: () => proposal('p-2') },
  { name: 'an account with an imported key active, a request at the head', active: 'imported', head: () => request('r-5', { address: A2 }) },
  // The notice's own component, drawn in both its places (a screen draws the inline one itself).
  { name: 'the Connected apps notice component, floating', notice: 'floating' },
  { name: 'the Connected apps notice component, inline', notice: 'inline' },
];

/** The wallet modules the provider imports, each replaced by a recording stand-in. */
const RECORDED_MODULES = [
  'src/wallet/store-keys.ts', 'src/config/networks.ts', 'src/wallet/biometric.ts', 'src/wallet/account-ids.ts', 'src/wallet/aa.ts',
  'src/wallet/pre-prompt-guard.ts', 'src/wallet/sessions.ts', 'src/wallet/walletconnect.ts', 'src/wallet/wc-sent.ts',
  'src/wallet/passkeys.ts', 'src/wallet/passkey-native.ts', 'src/wallet/wc-extensions.ts', 'src/wallet/spending-gate.ts',
  'src/wallet/activity-sentences.ts',
];
const shortName = (rel) => rel.split('/').pop().replace(/\.tsx?$/, '');

/**
 * The providers of the provider's imports for one helper `m` (the helper, or
 * a mutant copy of it), reading the state being drawn from `cur`.
 */
function worldOf(m, hooks, cur) {
  const rec = (rel, name, impl = null) => hooks.recorder(`${shortName(rel)}.${name}`, impl);
  /** A module whose every name is a recorder, except the answers given in `specifics`. */
  const recorded = (rel, specifics = {}) => {
    const made = new Map();
    return new Proxy(specifics, {
      has: () => true,
      get(target, key) {
        if (typeof key !== 'string') return undefined;
        if (Object.hasOwn(target, key)) return target[key];
        if (!made.has(key)) made.set(key, rec(rel, key));
        return made.get(key);
      },
    });
  };
  const files = Object.fromEntries(RECORDED_MODULES.map((rel) => [rel, recorded(rel)]));
  files['src/wallet/WalletContext.tsx'] = { useWallet: () => cur.wallet };
  files['src/wallet/PrefsContext.tsx'] = { usePrefs: () => ({ evmChain: cur.evmChain }) };
  files['src/wallet/app-lock-state.ts'] = { useAppLock: () => ({ locked: cur.locked }) };
  files['src/wallet/watch-only.ts'] = {
    walletConnectAddressFor: rec('src/wallet/watch-only.ts', 'walletConnectAddressFor', (active, address) => (active?.watchOnly ? null : address)),
    WATCH_ONLY_WC_REFUSAL: 'A watch-only account cannot connect.',
  };
  files['src/wallet/useDelegation.ts'] = { useAccountDelegation: rec('src/wallet/useDelegation.ts', 'useAccountDelegation', () => ({ status: cur.delegation })) };
  files['src/wallet/delegation.ts'] = {
    delegationLabelSuffix: rec('src/wallet/delegation.ts', 'delegationLabelSuffix', (status) => (status === 'kernel' ? ' · upgraded (Kernel v3.3)' : '')),
  };
  files['src/wallet/accounts.ts'] = {
    accountLabel: rec('src/wallet/accounts.ts', 'accountLabel', (name, address) => `${name} (${address.slice(0, 6)}…${address.slice(-4)})`),
  };
  files['src/wallet/send.ts'] = recorded('src/wallet/send.ts', { EVM_CHAIN_ID: EVM, QUOTE_ENDPOINT_CHANGED_TITLE: 'The endpoint changed' });
  files['src/wallet/browser-bridge.ts'] = recorded('src/wallet/browser-bridge.ts', {
    BrowserBridgeClient: rec('src/wallet/browser-bridge.ts', 'BrowserBridgeClient', () => cur.browser),
    CompositeWcClient: rec('src/wallet/browser-bridge.ts', 'CompositeWcClient', () => cur.composite),
    isBrowserTopic: rec('src/wallet/browser-bridge.ts', 'isBrowserTopic', (topic) => String(topic).startsWith('browser:')),
  });
  files['src/wallet/wc-controller.ts'] = { WcController: rec('src/wallet/wc-controller.ts', 'WcController', () => cur.controller) };
  files['src/components/WcApprovalSheet.tsx'] = {
    WcApprovalSheet: m.standIn('WcApprovalSheet'),
    WcSentView: m.standIn('WcSentView'),
  };
  files['src/wallet/wc-approval.ts'] = { txApprovalAllowed: rec('src/wallet/wc-approval.ts', 'txApprovalAllowed') };
  const packages = {
    react: hooks.react,
    'react-native': { ...m.RN, Alert: { alert: hooks.recorder('Alert.alert') } },
    '@shiba-wallet/chains-evm': { toHex: hooks.recorder('chains-evm.toHex') },
  };
  return { files, packages };
}

/** Sets `cur` to the state `spec` (fresh objects, named for the drawing); returns the provider's own state. */
function enter(hooks, cur, spec) {
  const { nameValue, recorder } = hooks;
  const head = spec.head ? spec.head() : null;
  if (head) nameValue(head, `${head.type} ${head.key}`);
  const sent = spec.sent ? spec.sent() : null;
  if (sent) nameValue(sent, `sent view ${sent.key}`);
  const active = ACTIVE[spec.active ?? 'a1'];
  const snapshot = {
    sessions: [],
    smartBindings: [],
    queue: head ? [head] : [],
    head,
    busyKey: spec.busy ?? null,
    answerOutstanding: spec.answerOutstanding ?? false,
    notices: spec.notices ?? [],
  };
  cur.locked = spec.locked ?? false;
  cur.delegation = spec.delegation ?? 'none';
  cur.evmChain = nameValue({ caip2: 'eip155:11155111', chainIdDecimal: 11155111, explorerTxBase: 'https://explorer.example/tx/' }, 'evmChain');
  cur.wallet = {
    status: spec.status ?? 'ready',
    accounts: [{ chainId: EVM, address: active.evmAddress }],
    signWith: recorder('wallet.signWith'),
    accountForEvmAddress: recorder('wallet.accountForEvmAddress', (address) => ACCOUNTS.find((a) => a.evmAddress.toLowerCase() === address.toLowerCase()) ?? null),
    activeAccount: nameValue({ ...active }, `active account ${active.name}`),
  };
  /** An object whose every method is a recorder named `<name>.<method>`, except the answers given. */
  const recordedObject = (name, answers = {}) => {
    const methods = new Map(Object.entries(answers).map(([k, impl]) => [k, recorder(`${name}.${k}`, impl)]));
    return nameValue(new Proxy({}, {
      get(_t, key) {
        if (typeof key !== 'string' || key === 'then') return undefined;
        if (!methods.has(key)) methods.set(key, recorder(`${name}.${key}`));
        return methods.get(key);
      },
    }), name);
  };
  cur.browser = recordedObject('browser bridge');
  cur.composite = recordedObject('composite client');
  cur.controller = recordedObject('controller', { getSnapshot: () => snapshot, dappName: (topic) => DAPP_NAMES[topic] ?? 'A dApp' });
  return { sent, seenNoticeId: spec.seen ?? 0, inlineNoticeClaims: spec.claims ?? 0 };
}

/** Where the notice's component is defined in tree `q`: its own file once it exists, the provider's before. */
const noticeFileOf = (q) => (q.exists(NOTICE_REL) ? NOTICE_REL : PROVIDER_REL);

/** The provider of tree `q` as helper `m` draws it: { draw(spec), shallow(spec), ev, m }. */
async function providerOf(q, m = EVAL) {
  const hooks = m.createHookStandIns();
  const cur = {};
  const { files, packages } = worldOf(m, hooks, cur);
  const ev = m.createEvaluator(q, join(DIR, `e${(scratch += 1)}`), { files, packages, transformers: [m.hookNamesTransformer] });
  const Provider = await ev.component(PROVIDER_REL, 'WalletConnectProvider');
  const Notice = await ev.component(noticeFileOf(q), 'ConnectedAppsNotice');
  const Screens = m.standIn('TheAppScreens');
  const run = (spec, draw) => {
    const state = enter(hooks, cur, spec);
    if (spec.notice) {
      const onDismiss = hooks.recorder('the screen\'s onDismiss');
      return hooks.render(Notice, { text: 'Scout disconnected.', onDismiss, placement: spec.notice }, { draw });
    }
    return hooks.render(Provider, { children: React.createElement(Screens) }, { state, runThrough: ['labelFor'], draw });
  };
  return { m, ev, hooks, draw: (spec) => run(spec, true), shallow: (spec) => run(spec, false).element };
}

// ---------------------------------------------------------------------------
// Reading a tree, state by state
// ---------------------------------------------------------------------------

const isHandler = (v) => v && typeof v === 'object' && !Array.isArray(v) && typeof v.fn === 'string' &&
  (json(Object.keys(v).sort()) === json(['calls', 'fn', 'returned']) || json(Object.keys(v).sort()) === json(['fn', 'threw']));

/**
 * A drawing split into what is drawn (each handed function by its name only)
 * and the handed functions: [{ at, fn, calls, returned | threw }].
 */
function splitDrawing(drawing) {
  const handlers = [];
  const walk = (v, at) => {
    if (isHandler(v)) {
      const { fn, ...rest } = v;
      handlers.push({ at, fn, ...rest });
      return `fn:${fn}`;
    }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${at}[${i}]`));
    if (v && typeof v === 'object') {
      const here = typeof v.el === 'string' ? `${at}${at ? ' > ' : ''}${v.el}${v.key !== undefined ? `#${v.key}` : ''}` : at;
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k === 'props' || k === 'children' ? here : `${here}.${k}`)]));
    }
    return v;
  };
  return { drawn: walk(drawing, ''), handlers };
}

/** What the tree `q` draws in every state: { states: { name: { drawn, handlers, render } | { problem } } }. */
async function readTree(q, m = EVAL) {
  const states = {};
  let provider;
  try {
    provider = await providerOf(q, m);
  } catch (e) {
    for (const spec of STATES) states[spec.name] = { problem: `the provider could not be taken from the file: ${e && e.message}` };
    return { states };
  }
  for (const spec of STATES) {
    try {
      const { drawing, calls } = provider.draw(spec);
      const { drawn, handlers } = splitDrawing(drawing);
      states[spec.name] = { drawn, handlers, render: calls };
    } catch (e) {
      states[spec.name] = { problem: `it could not be drawn: ${e && e.message}` };
    }
  }
  return { states };
}

// ---------------------------------------------------------------------------
// Differences from the record
// ---------------------------------------------------------------------------

const KIND_ORDER = ['problem', 'added', 'gone', 'drawing', 'handlers', 'render'];

/** The first place two values differ, as "path: a -> b". */
function firstDifference(a, b, path = '') {
  if (json(a) === json(b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    const keys = Array.isArray(a) ? [...Array(Math.max(a.length, b.length)).keys()] : [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    for (const k of keys) {
      const d = firstDifference(a[k], b[k], `${path}${Array.isArray(a) ? `[${k}]` : `.${k}`}`);
      if (d !== null) return d;
    }
  }
  const short = (v) => {
    const t = v === undefined ? '(none)' : json(v);
    return t.length > 160 ? `${t.slice(0, 157)}...` : t;
  };
  return `${path || '(whole)'}: ${short(a)} -> ${short(b)}`;
}

/** Every difference between the record and a reading: [{ state, difference, line }]. */
function differencesOf(record, now) {
  const out = [];
  for (const name of [...new Set([...Object.keys(record.states), ...Object.keys(now.states)])]) {
    const a = record.states[name];
    const b = now.states[name];
    const found = [];
    if (b?.problem) found.push(['problem', b.problem]);
    else if (a === undefined) found.push(['added', 'a state the record does not have']);
    else if (b === undefined) found.push(['gone', 'a state of the record the suite no longer draws']);
    else {
      if (json(a.drawn) !== json(b.drawn)) found.push(['drawing', firstDifference(a.drawn, b.drawn)]);
      if (json(a.handlers) !== json(b.handlers)) found.push(['handlers', firstDifference(a.handlers, b.handlers)]);
      if (json(a.render) !== json(b.render)) found.push(['render', firstDifference(a.render, b.render)]);
    }
    found.sort((x, y) => KIND_ORDER.indexOf(x[0]) - KIND_ORDER.indexOf(y[0]));
    for (const [difference, text] of found) out.push({ state: name, difference, line: `state "${name}": ${difference}: ${text}` });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The record: taking it, and bringing it up to date
// ---------------------------------------------------------------------------

const RECORD_ABOUT = 'What the WalletConnect provider (src/wallet/WalletConnectContext.tsx) draws over the screens, as check-wc-host.mjs reads it: for each state of the suite, the element tree with its props, keys and slots (drawn), what each function handed to an element calls when called with stand-in arguments (handlers), and the calls made while the provider is drawn, in order (render). First taken from the tree before src/components/WcSheetHost.tsx existed (`--record`); brought up to date with `--update-record`, which prints every difference it accepts.';
const recordText = (tree) => `${JSON.stringify({ about: RECORD_ABOUT, ...tree }, null, 1)}\n`;
const UPDATE_FLAG = '--update-record';
const RECORD_FLAG = '--record';
const ACCEPT_FLAGS = {
  drawing: '--accept-drawing-changes',
  handlers: '--accept-handler-changes',
  render: '--accept-render-call-changes',
  added: '--accept-states-added-or-gone',
  gone: '--accept-states-added-or-gone',
};
const KNOWN_FLAGS = new Set([UPDATE_FLAG, ...Object.values(ACCEPT_FLAGS)]);

/** Brings the record in `file` up to date from the reading `now`: { status: 'nothing' | 'written' | 'refused', differences }. */
function updateRecord(file, accepted, log, now) {
  const record = JSON.parse(readFileSync(file, 'utf8'));
  const differences = differencesOf(record, now);
  if (differences.length === 0) {
    log('check-wc-host: nothing differs from the record; nothing written.');
    return { status: 'nothing', differences };
  }
  log(`check-wc-host: ${differences.length} difference(s) from the record:`);
  for (const d of differences) log(`  ${d.line}`);
  const problems = differences.filter((d) => d.difference === 'problem');
  const missing = [...new Set(differences.filter((d) => ACCEPT_FLAGS[d.difference] !== undefined).map((d) => ACCEPT_FLAGS[d.difference]))].filter((f) => !accepted.has(f)).sort();
  if (problems.length > 0 || missing.length > 0) {
    if (problems.length > 0) log(`refused: ${problems.length} state(s) could not be drawn (see "problem" above); no flag accepts that.`);
    if (missing.length > 0) log(`refused: these differences need ${missing.join(' and ')}; nothing written.`);
    return { status: 'refused', differences };
  }
  writeFileSync(file, recordText(now));
  log(`written: ${file}`);
  return { status: 'written', differences };
}

if (process.argv.includes(RECORD_FLAG)) {
  const present = HOST_FILES.filter((rel) => existsSync(join(APP_ROOT, rel)));
  if (present.length > 0) {
    console.log(`check-wc-host: --record reads the tree before the host existed, and this one has ${present.join(', ')}; use --update-record. Nothing written.`);
    process.exit(1);
  }
  const tree = await readTree(appSource);
  const problems = Object.entries(tree.states).filter(([, s]) => s.problem).map(([name, s]) => `${name}: ${s.problem}`);
  if (problems.length > 0) {
    console.log(`check-wc-host: ${problems.length} state(s) could not be drawn; nothing written:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  writeFileSync(FIXTURE_FILE, recordText(tree));
  console.log(`check-wc-host: recorded ${Object.keys(tree.states).length} states into ${FIXTURE_FILE}`);
  process.exit(0);
}

if (process.argv.includes(UPDATE_FLAG)) {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => !KNOWN_FLAGS.has(a));
  if (unknown.length > 0) {
    console.log(`check-wc-host: unknown flag(s) ${unknown.join(', ')}; the flags are ${[...KNOWN_FLAGS].join(', ')}. Nothing written.`);
    process.exit(1);
  }
  const accepted = new Set(args.filter((a) => Object.values(ACCEPT_FLAGS).includes(a)));
  const { status } = updateRecord(process.env[RECORD_FILE_ENV] || FIXTURE_FILE, accepted, (line) => console.log(line), await readTree(appSource));
  process.exit(status === 'refused' ? 1 : 0);
}

// ---------------------------------------------------------------------------
// 1. The tree against the record
// ---------------------------------------------------------------------------

const FIXTURE_TEXT = readFileSync(FIXTURE_FILE, 'utf8');
const RECORD = JSON.parse(FIXTURE_TEXT);
const NOW = await readTree(appSource);

console.log('check-wc-host: what the provider draws, state by state, against the record');
check(`the record holds every state of the suite and no other (${STATES.length})`,
  json(Object.keys(RECORD.states)) === json(STATES.map((s) => s.name)), json(Object.keys(RECORD.states)));
for (const spec of STATES) {
  const was = RECORD.states[spec.name];
  const is = NOW.states[spec.name];
  if (is.problem || was === undefined) {
    check(`state "${spec.name}": drawn and in the record`, false, is.problem ?? 'not in the record');
    continue;
  }
  check(`state "${spec.name}": draws what the record holds`, json(is.drawn) === json(was.drawn), firstDifference(was.drawn, is.drawn));
  check(`state "${spec.name}": every function handed to an element calls what the record holds`, json(is.handlers) === json(was.handlers), firstDifference(was.handlers, is.handlers));
  check(`state "${spec.name}": the calls made while drawing are the recorded ones, in order`, json(is.render) === json(was.render), firstDifference(was.render, is.render));
}

// ---------------------------------------------------------------------------
// 2. How the provider and its host are put together
// ---------------------------------------------------------------------------

console.log('');
console.log('check-wc-host: the provider draws only through its host, and the host only draws');
const HOST_PRESENT = appSource.exists(HOST_REL);
check(`the host exists (${HOST_REL}) and the notice has a file of its own (${NOTICE_REL})`, HOST_PRESENT && appSource.exists(NOTICE_REL));

/** The tag names of every JSX element of a file, each once, sorted. */
function jsxTagsOf(q, rel) {
  const tags = new Set();
  const visit = (n) => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) tags.add(n.tagName.getText());
    ts.forEachChild(n, visit);
  };
  visit(q.parse(rel));
  return [...tags].sort();
}

/**
 * The rules of the structure, on tree `q`: [what, holds, detail]. Each is
 * shown by mutants below.
 */
async function structureRules(q) {
  const out = [];
  let provider;
  try {
    provider = await providerOf(q);
  } catch (e) {
    return [['the provider is taken from its file', false, String(e && e.message)]];
  }
  // 1. One host, unkeyed, in every state: React keeps it, and the screens' view inside it, mounted.
  let Host = null;
  try {
    Host = await provider.ev.component(HOST_REL, 'WcSheetHost');
  } catch (e) {
    out.push(['the host is taken from its file', false, String(e && e.message)]);
  }
  const bad = [];
  for (const spec of STATES.filter((st) => !st.notice)) {
    try {
      const el = provider.shallow(spec);
      const only = el?.props?.children;
      const ok = el && React.isValidElement(only) && only.type === Host && only.key === null && Object.keys(el.props).sort().join() === 'children,value';
      if (!ok) bad.push(spec.name);
    } catch (e) {
      bad.push(`${spec.name} (${e && e.message})`);
    }
  }
  out.push(['in every state the provider draws its context\'s provider with one child, an unkeyed WcSheetHost, so the host and the screens inside it are never remounted by a request',
    Host !== null && bad.length === 0, bad.join('; ')]);
  // 2. The host keeps no state, reads no context and calls no hook, and is a plain function.
  try {
    const fn = q.findFunction(HOST_REL, 'WcSheetHost');
    const hooks = q.calls(fn).map((c) => c.name).filter((n) => /(^|\.)use[A-Z]/.test(n));
    const plain = q.parse(HOST_REL).statements.some((st) => ts.isFunctionDeclaration(st) && st.name?.text === 'WcSheetHost' &&
      st.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword));
    out.push(['the host calls no hook (no state, no context, no effect) and is exported as a plain function, so React draws it exactly when it draws the provider, with that render\'s values',
      hooks.length === 0 && plain, `hooks: ${json(hooks)}, plain export: ${plain}`]);
  } catch (e) {
    out.push(['the host calls no hook and is exported as a plain function', false, String(e && e.message)]);
  }
  // 3. The provider's own JSX: its context's provider and the host, nothing else.
  const tags = jsxTagsOf(q, PROVIDER_REL);
  out.push(['the provider\'s file draws two elements only: its context\'s provider and WcSheetHost',
    json(tags) === json(['WalletConnectContext.Provider', 'WcSheetHost']), json(tags)]);
  // 4. The notice: defined once, in its own file; every user imports it from there.
  const definers = q.scanTree('src').filter((f) => q.parse(f).statements.some((st) => ts.isFunctionDeclaration(st) && st.name?.text === 'ConnectedAppsNotice'));
  const users = q.scanTree('src').filter((f) => f !== NOTICE_REL && q.namesIn(f).identifiers.has('ConnectedAppsNotice'));
  const wrongImport = users.filter((f) => !q.imports(f).some((i) => i.imported === 'ConnectedAppsNotice' && q.resolveModule(f, i.module) === NOTICE_REL));
  out.push([`the Connected apps notice is defined once, in ${NOTICE_REL}, and every file that names it imports it from there (${users.join(', ')})`,
    json(definers) === json([NOTICE_REL]) && users.length > 0 && wrongImport.length === 0 && !users.includes(PROVIDER_REL), `defined in ${json(definers)}; not imported from there: ${json(wrongImport)}`]);
  return out;
}

for (const [what, holds, detail] of await structureRules(appSource)) check(what, holds, detail);

/** A tree with one literal edit: null when the anchor is not found exactly once. */
function edited(q, file, from, to) {
  const text = q.text(file);
  if (text.split(from).length !== 2) return null;
  return q.withOverlay({ [file]: text.replace(from, to) });
}

const STRUCTURE_MUTANTS = [
  ['the provider gives its host a key per request (it would remount the screens)', PROVIDER_REL, '      <WcSheetHost\n        sheetShown', '      <WcSheetHost\n        key={head?.key ?? \'none\'}\n        sheetShown'],
  ['the host keeps state of its own', HOST_REL, '  return (\n    <View style={styles.fill}>', '  const [extra] = React.useState(0);\n  void extra;\n  return (\n    <View style={styles.fill}>'],
  ['the provider draws a view of its own again', PROVIDER_REL, '      </WcSheetHost>\n', '      </WcSheetHost>\n      <View />\n'],
  ['the in-app browser imports the notice from the provider again', 'src/screens/BrowserScreen.tsx',
    "import { ConnectedAppsNotice } from '../components/ConnectedAppsNotice';\n", "import { ConnectedAppsNotice } from '../wallet/WalletConnectContext';\n"],
];
for (const [what, file, from, to] of STRUCTURE_MUTANTS) {
  const q = edited(appSource, file, from, to);
  if (q === null) {
    check(`…mutant caught: ${what}`, false, `the mutant could not be built: the anchor is not found exactly once in ${file}`);
    continue;
  }
  const rules = await structureRules(q);
  check(`…mutant caught: ${what}`, rules.some(([, holds]) => !holds), rules.filter(([, h]) => !h).map(([w]) => w).join(' | ') || 'every rule held');
}

// ---------------------------------------------------------------------------
// 3. What the wallet folder still takes from the drawing side
// ---------------------------------------------------------------------------

console.log('');
console.log('check-wc-host: what the wallet folder takes from components, screens, the shared pieces, the theme and React Native');
/**
 * Every name the files of src/wallet take from React Native, src/components,
 * src/screens, src/ui and the theme, with the reason it stays. The provider
 * draws only through its host; the rest draws nothing, except the banner of
 * connectivity.ts.
 */
const WALLET_DRAWING_IMPORTS = [
  { file: 'src/wallet/WalletConnectContext.tsx', module: '../components/WcSheetHost', names: ['WcSheetHost', 'type WcSheetHostOverlay'], why: 'the host the provider draws through, and the type of what it hands it' },
  { file: 'src/wallet/WalletConnectContext.tsx', module: 'react-native', names: ['Alert'], why: 'the provider\'s alerts after an answer' },
  { file: 'src/wallet/spending-gate.ts', module: 'react-native', names: ['Alert'], why: 'the spending limit\'s alerts: its refusal, and its question before the device prompt' },
  { file: 'src/wallet/wallet-provider/useWalletListeners.ts', module: 'react-native', names: ['AppState'], why: 'whether the app is in the foreground' },
  { file: 'src/wallet/connectivity.ts', module: 'react-native', names: ['StyleSheet', 'Text', 'View', 'type StyleProp', 'type ViewStyle'], why: 'it draws the offline banner itself' },
  { file: 'src/wallet/connectivity.ts', module: '../theme', names: ['useTheme'], why: 'the offline banner\'s colours' },
  { file: 'src/wallet/deep-links.ts', module: 'react-native', names: ['require()'], why: 'Linking, loaded lazily so that the module loads under Node' },
  { file: 'src/wallet/navigation-bar.ts', module: 'react-native', names: ['require()'], why: 'Platform, loaded lazily' },
  { file: 'src/wallet/notifications.ts', module: 'react-native', names: ['require()'], why: 'Platform, loaded lazily' },
  { file: 'src/wallet/pin-native-scrypt.ts', module: 'react-native', names: ['require()'], why: 'TurboModuleRegistry, loaded lazily' },
  { file: 'src/wallet/screen-protection.ts', module: 'react-native', names: ['require()'], why: 'AppState and Platform, loaded lazily' },
];
const DRAWING_PLACES = { packages: ['react-native'], folders: ['src/components', 'src/screens', 'src/ui'], files: ['src/theme.ts', 'src/theme-tokens.ts', 'src/theme-palette.ts'] };
for (const [what, holds, detail] of SQ.importRuleRows(appSource, { label: 'src/wallet', dir: 'src/wallet', from: DRAWING_PLACES, allowed: WALLET_DRAWING_IMPORTS })) check(what, holds, detail);
// The provider's own mutants of the rule: a component imported to draw with, and a name more from an allowed module.
for (const [what, from, to] of [
  ['the provider imports a shared piece to draw with', "import { Alert } from 'react-native';\n", "import { Alert } from 'react-native';\nimport { Button } from '../ui/Button';\nvoid Button;\n"],
  ['the provider imports the approval sheet itself again', "import { Alert } from 'react-native';\n", "import { Alert } from 'react-native';\nimport { WcApprovalSheet } from '../components/WcApprovalSheet';\nvoid WcApprovalSheet;\n"],
  ['the provider takes the rule of approval from the sheet again', "} from './wc-approval';\n", "} from '../components/WcApprovalSheet';\n"],
  ['the provider takes the app lock from the lock screen again', "import { useAppLock } from './app-lock-state';\n", "import { useAppLock } from '../components/LockGate';\n"],
  ['the provider takes the spending gate from the spending-limit views again', "import { spendingGateForQuote } from './spending-gate';\n", "import { spendingGateForQuote } from '../components/SpendingPolicyViews';\n"],
  ['the provider imports a view from React Native again', "import { Alert } from 'react-native';", "import { Alert, View } from 'react-native';"],
  ['the provider re-exports the notice', "export function useWalletConnect()", "export { ConnectedAppsNotice } from '../components/ConnectedAppsNotice';\n\nexport function useWalletConnect()"],
]) {
  const q = edited(appSource, PROVIDER_REL, from, to);
  if (q === null) {
    check(`src/wallet: mutant caught, ${what}`, false, `the mutant could not be built: the anchor is not found exactly once in ${PROVIDER_REL}`);
    continue;
  }
  const rows = SQ.importRuleRows(q, { label: 'm', dir: 'src/wallet', from: DRAWING_PLACES, allowed: WALLET_DRAWING_IMPORTS });
  check(`src/wallet: mutant caught, ${what}`, !rows[0][1], rows[0][2] || 'the rule passed on it');
}

// ---------------------------------------------------------------------------
// 4. Mutants of the host and of the provider, against the record
// ---------------------------------------------------------------------------

console.log('');
console.log('check-wc-host: mutants of the host, the provider and the notice, each caught against the record in the state named');
/** [what, file, from, to, the state in which it must show]. */
const DRAWING_MUTANTS = [
  ['the screens no longer hidden from a screen reader while a sheet shows (host)', HOST_REL, '{...behindSheetA11yProps(sheetShown)}', '{...behindSheetA11yProps(false)}', 'a session proposal at the head'],
  ['the screens hidden while no sheet shows (host)', HOST_REL, '{...behindSheetA11yProps(sheetShown)}', '{...behindSheetA11yProps(true)}', 'no request'],
  ['the screens hidden only for the sheet, not for the sent view (provider)', PROVIDER_REL, 'const sheetShown = Boolean(sentShown) || Boolean(head);', 'const sheetShown = Boolean(head);', 'the sent view alone'],
  ['the screens\' view made collapsable (host)', HOST_REL, ' collapsable={false} {...behindSheetA11yProps', ' {...behindSheetA11yProps', 'no request'],
  ['the screens wrapped only while a sheet shows, so a request remounts them (host)', HOST_REL,
    '      <View style={styles.fill} collapsable={false} {...behindSheetA11yProps(sheetShown)}>\n        {children}\n      </View>',
    '      {sheetShown ? (\n        <View style={styles.fill} collapsable={false} {...behindSheetA11yProps(sheetShown)}>\n          {children}\n        </View>\n      ) : (\n        children\n      )}',
    'no request'],
  ['the sheet drawn before the sent view (provider)', PROVIDER_REL, "= sentShown\n    ? { kind: 'sent'", "= sentShown && !head\n    ? { kind: 'sent'", 'the sent view, with a request waiting behind it'],
  ['the sent view and the sheet swapped in the host', HOST_REL, "overlay.kind === 'sent' ? (", "overlay.kind !== 'sent' ? (", 'the sent view alone'],
  ['the sheet\'s key dropped (host)', HOST_REL, ' key={overlay.sheet.item.key}', '', 'a session proposal at the head'],
  ['the sent view\'s key dropped (host)', HOST_REL, ' key={overlay.result.key}', '', 'the sent view alone'],
  ['the sheet\'s onApprove ignoring the acknowledgement (provider)', PROVIDER_REL, 'onApprove(head, q, o, c, signer, ack, step)', 'onApprove(head, q, o, c, signer, false, step)', 'a session proposal at the head'],
  ['the sheet\'s onApprove ignoring the step (provider)', PROVIDER_REL, 'onApprove(head, q, o, c, signer, ack, step)', 'onApprove(head, q, o, c, signer, ack)', 'a signing request of a regular account at the head, another request busy and an earlier answer running'],
  ['the sheet\'s Reject approving instead (provider)', PROVIDER_REL, 'onReject: () => onReject(head),', 'onReject: () => onApprove(head, null, false),', 'a session proposal at the head'],
  ['the sheet\'s Reject handing on a copy of the request, not the request (provider)', PROVIDER_REL, 'onReject: () => onReject(head),', 'onReject: () => onReject({ ...head }),', 'a session proposal at the head'],
  ['the sheet shown busy while another request is busy (provider)', PROVIDER_REL, 'busy: snapshot.busyKey === head.key,', 'busy: snapshot.busyKey !== null,', 'a signing request of a regular account at the head, another request busy and an earlier answer running'],
  ['the earlier answer not handed to the sheet (provider)', PROVIDER_REL, 'earlierAnswerRunning: snapshot.answerOutstanding,', 'earlierAnswerRunning: false,', 'a signing request of a regular account at the head, another request busy and an earlier answer running'],
  ['the floating notice shown although a screen claimed it (host)', HOST_REL, 'visibleNotice && inlineNoticeClaims === 0 ?', 'visibleNotice ?', 'a notice a screen shows inline (claimed)'],
  ['the account label of a smart-account request naming the smart account instead of its owner (provider)', PROVIDER_REL,
    "head.type === 'request' ? (head.smart ? head.smart.owner : head.address) : ethAddress", "head.type === 'request' ? head.address : ethAddress",
    'a signing request of a smart account whose owner is the active, upgraded account'],
  ['the imported-key notice fed by nothing (provider)', PROVIDER_REL, 'importedKey: activeAccount?.imported === true,', 'importedKey: false,', 'an account with an imported key active, a request at the head'],
  ['the sent view\'s Done clearing it another way (provider)', PROVIDER_REL, "{ kind: 'sent', result: sentShown, onDone: onSentDone }", "{ kind: 'sent', result: sentShown, onDone: () => setSent(null) }", 'the sent view alone'],
  ['the floating notice four points higher (notice)', NOTICE_REL, '    top: 56,', '    top: 52,', 'a notice floating over the screen'],
  ['the inline notice without its bottom border (notice)', NOTICE_REL, '    borderBottomWidth: 1,\n', '', 'the Connected apps notice component, inline'],
];
for (const [what, file, from, to, state] of DRAWING_MUTANTS) {
  const q = edited(appSource, file, from, to);
  if (q === null) {
    check(`…mutant caught: ${what}`, false, `the mutant could not be built: the anchor is not found exactly once in ${file}`);
    continue;
  }
  const differences = differencesOf(RECORD, await readTree(q));
  const named = state === null ? differences : differences.filter((d) => d.state === state);
  check(`…mutant caught: ${what}${state === null ? '' : ` (in "${state}")`}`, named.length > 0,
    named.length > 0 ? named[0].line : `differences elsewhere: ${differences.map((d) => d.line).join(' | ') || 'none'}`);
}

// ---------------------------------------------------------------------------
// 5. The helper's stand-ins, with mutants of a copy of it
// ---------------------------------------------------------------------------

console.log('');
console.log('check-wc-host: each stand-in of the helper (ui-pieces-eval.mjs) matters to the reading: a copy with it broken reads differently');
const EVAL_LOADER = mutantLoader({ root: HERE, tag: 'wc-host-eval' });
const EVAL_MUTANTS = [
  ['useState ignoring the state being drawn', 'const value = Object.hasOwn(s.state, name) ? s.state[name] : typeof initial === \'function\' ? initial() : initial;\n      return [value, recorder(`setState(${name})`)];',
    'const value = typeof initial === \'function\' ? initial() : initial;\n      return [value, recorder(`setState(${name})`)];'],
  ['useCallback never running the functions it is told to (the label lookup)', 'return recorder(name, s.runThrough.has(name) ? fn : null);', 'return recorder(name, null);'],
  ['useMemo not calling its function', '      record({ hook: \'useMemo\', name, deps: describe(deps) });\n      return make();', '      record({ hook: \'useMemo\', name, deps: describe(deps) });\n      return undefined;'],
  ['an effect run during the drawing', "    const [name, [, deps]] = split(a);\n    during(hook);", "    const [name, [run, deps]] = split(a);\n    during(hook);\n    run();"],
  ['a recorder losing its arguments', 'record({ call: name, args: args.map((a) => describe(a)) });', 'record({ call: name, args: [] });'],
  ['the hooks left unnamed (no transformer)', "      return f.updateVariableDeclaration(node, node.name, node.exclamationToken, node.type, marked(node.initializer, bindingName(node.name), visit));\n",
    '      return ts.visitEachChild(node, visit, context);\n'],
  ['keys not drawn', 'const keyed = key === null || key === undefined ? {} : { key };', 'const keyed = {};'],
  ['empty slots left out', 'Array.isArray(children) ? children.map((c) => drawKeyed(c)) : [drawKeyed(children)]', 'Array.isArray(children) ? children.map((c) => drawKeyed(c)).filter((c) => c !== null) : [drawKeyed(children)]'],
  ['a handed function drawn by its name only, never called', 'const { value, calls } = withTrace(() => v(...PROP_CALL_ARGUMENTS));', 'const { value, calls } = withTrace(() => undefined);'],
  ['a named value described by its content', "    if (isNamed(v)) return `‹${names.get(v)}›`;\n    if (typeof v === 'function') return `fn:", "    if (typeof v === 'function') return `fn:"],
  ['a component of the app drawn as a stand-in would be (not called)', '      const rendered = drawKeyed(type(props));', '      const rendered = `<${type.name}>`;'],
];
for (const [what, from, to] of EVAL_MUTANTS) {
  let m;
  try {
    m = await EVAL_LOADER.mutate('ui-pieces-eval.mjs', [[from, to]]);
  } catch (e) {
    check(`…mutant of the helper caught: ${what}`, false, `the mutant could not be built: ${e && e.message}`);
    continue;
  }
  const differences = differencesOf(RECORD, await readTree(appSource, m));
  if (process.env.CHECK_WC_HOST_SHOW_MUTANTS) console.log(`    ${what}: ${differences.length} difference(s); first: ${differences[0]?.line.slice(0, 300)}`);
  check(`…mutant of the helper caught: ${what}`, differences.length > 0, differences.length > 0 ? differences[0].line : 'the copy reads the tree as the record holds it');
}

// ---------------------------------------------------------------------------
// 6. The record's commands
// ---------------------------------------------------------------------------

console.log('');
console.log('check-wc-host: --update-record and --record');
mkdirSync(DIR, { recursive: true });
const RECORD_COPY = join(DIR, 'record-copy.json');
const SAMPLE_STATE = STATES[1].name;

/** The update run on a copy of the record changed by `change`, against the reading `given`: { status, written, lines, after }. */
function updateCase(change, flags, given = NOW) {
  const copy = JSON.parse(FIXTURE_TEXT);
  change(copy);
  const text = `${JSON.stringify(copy, null, 1)}\n`;
  writeFileSync(RECORD_COPY, text);
  const lines = [];
  const { status } = updateRecord(RECORD_COPY, new Set(flags), (l) => lines.push(l), given);
  const after = readFileSync(RECORD_COPY, 'utf8');
  return { status, written: after !== text, lines, after };
}
const nothing = updateCase(() => {}, []);
check('nothing differs: "nothing written", and the record is left as it is', nothing.status === 'nothing' && !nothing.written, nothing.lines.join(' | '));
const KINDS = [
  ['what a state draws', '--accept-drawing-changes', (r) => { r.states[SAMPLE_STATE].drawn.props.value.initBusy = true; }, / drawing: /],
  ['what a handed function calls', '--accept-handler-changes', (r) => { r.states[SAMPLE_STATE].handlers[0].calls = []; }, / handlers: /],
  ['the calls made while drawing', '--accept-render-call-changes', (r) => { r.states[SAMPLE_STATE].render.pop(); }, / render: /],
  ['a state the record does not have', '--accept-states-added-or-gone', (r) => { delete r.states[SAMPLE_STATE]; }, / added: /],
  ['a state of the record no longer drawn', '--accept-states-added-or-gone', (r) => { r.states['a state taken out'] = r.states[SAMPLE_STATE]; }, / gone: /],
];
for (const [what, flag, change, line] of KINDS) {
  const without = updateCase(change, []);
  const other = updateCase(change, Object.values(ACCEPT_FLAGS).filter((f) => f !== flag));
  const withFlag = updateCase(change, [flag]);
  check(`${what}: printed, refused without ${flag} (nothing written) and with every other flag, written with it`,
    without.status === 'refused' && !without.written && without.lines.some((l) => line.test(l)) && without.lines.some((l) => l.includes(flag)) &&
      other.status === 'refused' && !other.written && withFlag.status === 'written' && withFlag.written && differencesOf(JSON.parse(withFlag.after), NOW).length === 0,
    `${without.lines.join(' | ')} || ${other.status} || ${withFlag.status}`);
}
const broken = JSON.parse(JSON.stringify(NOW));
broken.states[SAMPLE_STATE] = { problem: 'it could not be drawn: (planted)' };
const problem = updateCase(() => {}, Object.values(ACCEPT_FLAGS), broken);
check('a state that cannot be drawn: refused with every flag, nothing written', problem.status === 'refused' && !problem.written && problem.lines.some((l) => /could not be drawn/.test(l)), problem.lines.join(' | '));
const runCommand = (args, env = {}) => spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...args], { cwd: APP_ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
writeFileSync(RECORD_COPY, FIXTURE_TEXT);
const unknown = runCommand(['--update-record', '--accept-everything'], { [RECORD_FILE_ENV]: RECORD_COPY });
check('a flag that is not one of the four is refused before anything is read (exit 1, the record copy unchanged)',
  unknown.status === 1 && /unknown flag\(s\) --accept-everything/.test(unknown.stdout) && readFileSync(RECORD_COPY, 'utf8') === FIXTURE_TEXT, `${unknown.status} ${unknown.stdout}`);
const whole = runCommand(['--update-record'], { [RECORD_FILE_ENV]: RECORD_COPY });
check('the command on the tree as it is, pointed at a copy of the record: "nothing differs", exit 0, the copy unchanged',
  whole.status === 0 && /nothing differs from the record; nothing written/.test(whole.stdout) && readFileSync(RECORD_COPY, 'utf8') === FIXTURE_TEXT, `${whole.status} ${whole.stdout}`);
const again = runCommand(['--record']);
check('--record refuses a tree that has the host (exit 1, the record unchanged)',
  again.status === 1 && /use --update-record\. Nothing written\./.test(again.stdout) && readFileSync(FIXTURE_FILE, 'utf8') === FIXTURE_TEXT, `${again.status} ${again.stdout}`);

console.log('');
console.log(`check-wc-host: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
