// Entirely OFFLINE: the sentences of the wallet layer live in the string
// table (src/i18n/en.ts and es.ts) and nowhere else.
//
// A wallet module used to export some sentences twice: as an English
// constant and as a table entry with the same English, a check keeping the
// two equal. The constants listed in MOVED below are gone; their modules and
// the screens that showed them now name the table entry by its key. Nothing a
// user reads is meant to change, in English or in Spanish, so this suite
// renders every moved sentence, in every state of the code that shows it, in
// both languages, and compares the result with a record taken from the code
// before the move (fixtures/wallet-words-before.json):
//
//   1. the moved constants: each is gone from its module and named nowhere
//      in src/, and its key gives, in English and in Spanish, exactly the
//      sentence the constant gave before (the recorded value, with the
//      parameters the constant had built in);
//   2. the wallet modules' behaviour: every sentence the moved code hands on
//      (an error's message, a describer's title and detail, the English
//      sentence wc-sent.ts puts in a WalletConnect view and the inbox, the
//      pending list's refusals) for every choice it makes, each rendered with
//      the app's language set to English and to Spanish, equals the record;
//   3. the screens: every place in a .tsx file that shows a moved sentence
//      (t('key'), or before the move localize(CONSTANT), tx(CONSTANT),
//      <T>{CONSTANT}</T> or the bare constant), grouped by the component that
//      shows it, renders in English and in Spanish what the record says, and
//      no such place is added or lost;
//   4. the language can change while the app runs: a component that shows a
//      moved sentence through t() calls useI18n() itself, so a change of
//      language re-renders it as the <T> element it replaced re-rendered
//      itself; and an error's message stays English whatever the language
//      was when the error was made, as the constant was.
//
// The record is rewritten only by `node scripts/check-wallet-words.mjs
// --record`, run on the code BEFORE a move (it reads the constants that a
// move removes); it prints every row it writes. After a deliberate rewording
// of a moved sentence (in English or in Spanish) the record must be taken
// again from the reworded tree and the change named in its review.
//
// Each rule is shown to catch a planted mutant. A mutant that cannot be built
// (its anchor is gone) is a FAIL line, never a silent pass.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { BROADCAST_TIMEOUT_MS, BroadcastTimeoutError, BroadcastUnansweredError } from '@shiba-wallet/chains-evm';
import { check, failed, memoryStore, passed, writeModuleCopies } from './harness.mjs';
import { appSource, createSourceQuery } from './source-query.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
const RECORD = join(HERE, 'fixtures', 'wallet-words-before.json');
const recording = process.argv.includes('--record');

const I = await import('../src/i18n/index.ts');
const bcast = await import('../src/wallet/broadcast-outcome.ts');
const wcSent = await import('../src/wallet/wc-sent.ts');
const pending = await import('../src/wallet/pending-transactions.ts');

const WAIT = Math.round(BROADCAST_TIMEOUT_MS / 1000);
const POLL = Math.round(pending.PENDING_POLL_MS / 1000);
const BO = 'src/wallet/broadcast-outcome.ts';
const PT = 'src/wallet/pending-transactions.ts';

// The moved constants: [module, exported name, key, the parameters the
// constant had built in]. Each was byte for byte the key's English with those
// parameters (shown when the record was taken; see `constants` in the record).
const MOVED = [
  [BO, 'BROADCAST_OUTCOME_UNKNOWN_TITLE', 'broadcast.unknown.title'],
  [BO, 'BROADCAST_TX_UNKNOWN_SENTENCE', 'broadcast.tx.unknown', { seconds: WAIT, poll: POLL }],
  [BO, 'BROADCAST_TX_UNKNOWN_UNLISTED_SENTENCE', 'broadcast.tx.unknownUnlisted', { seconds: WAIT }],
  [BO, 'BROADCAST_USEROP_UNKNOWN_SENTENCE', 'broadcast.userop.unknown', { seconds: WAIT }],
  [BO, 'BROADCAST_USEROP_UNKNOWN_UNLISTED_SENTENCE', 'broadcast.userop.unknownUnlisted', { seconds: WAIT }],
  [BO, 'BROADCAST_UNKNOWN_SENTENCE', 'broadcast.unknown', { seconds: WAIT }],
  [BO, 'BROADCAST_OUTCOME_OPEN_TITLE', 'broadcast.open.title'],
  [BO, 'BROADCAST_TX_OPEN_SENTENCE', 'broadcast.tx.open', { poll: POLL }],
  [BO, 'BROADCAST_TX_OPEN_UNLISTED_SENTENCE', 'broadcast.tx.openUnlisted'],
  [BO, 'BROADCAST_USEROP_OPEN_SENTENCE', 'broadcast.userop.open'],
  [BO, 'BROADCAST_USEROP_OPEN_UNLISTED_SENTENCE', 'broadcast.userop.openUnlisted'],
  [BO, 'BROADCAST_OPEN_SENTENCE', 'broadcast.open'],
  [BO, 'BROADCAST_OUTCOME_NONCE_USED_TITLE', 'broadcast.nonceUsed.title'],
  [BO, 'BROADCAST_TX_NONCE_USED_SENTENCE', 'broadcast.tx.nonceUsed', { poll: POLL }],
  [BO, 'BROADCAST_TX_NONCE_USED_UNLISTED_SENTENCE', 'broadcast.tx.nonceUsedUnlisted'],
  [BO, 'BROADCAST_ALREADY_HANDED_OVER_TITLE', 'broadcast.handedOver.title'],
  [BO, 'BROADCAST_ALREADY_HANDED_OVER_SENTENCE', 'broadcast.handedOver'],
  [BO, 'BROADCAST_ALREADY_HANDED_OVER_UNLISTED_SENTENCE', 'broadcast.handedOverUnlisted'],
  [PT, 'PENDING_READ_ONLY_MESSAGE', 'pending.unreadable'],
  [PT, 'SOLANA_NO_REPLACEMENT_SENTENCE', 'pending.solana.cannotReplace'],
  [PT, 'CANCEL_EXPLAINER', 'pending.replace.cancelExplainer'],
  [PT, 'SPEED_UP_EXPLAINER', 'pending.replace.speedUpExplainer'],
  [PT, 'REPLACEMENT_SPENDING_NOTE', 'pending.replace.spendingNote'],
].map(([module, name, key, params]) => ({ module, name, key, params }));
const MOVED_BY_NAME = new Map(MOVED.map((m) => [m.name, m]));
const MOVED_KEYS = new Set(MOVED.map((m) => m.key));

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** Runs `fn` with the app's language (of the accessor module `i18n`) set to `lang`, and back to English after. */
async function inLanguage(i18n, lang, fn) {
  i18n.setActiveLanguage(lang);
  try {
    return await fn();
  } finally {
    i18n.setActiveLanguage('en');
  }
}

const H_TX = `0x${'ab'.repeat(32)}`;
const H_OP = `0x${'cd'.repeat(32)}`;
const CHAIN = 'eip155:11155111';
const KINDS = ['tx', 'userop'];
const REASONS = [undefined, 'timeout', 'server-error', 'connection', 'nonce-used'];
const shown = (d) => (d === null ? 'null' : `${d.title}\n${d.detail}${d.technical === undefined ? '' : `\n[technical] ${d.technical}`}`);

/**
 * The rows of the wallet modules' behaviour: [section, id, render(lang)].
 * `env` holds the modules (the real ones, or a mutant's copies).
 */
function behaviourRows(env) {
  const { i18n, bo, wc, pt } = env;
  const rows = [];
  const add = (section, id, fn) => rows.push([section, id, fn]);
  const unknownError = (kind, recorded, reason) =>
    new bo.BroadcastOutcomeUnknownError({ kind, hash: kind === 'tx' ? H_TX : H_OP, chain: CHAIN, recorded, technical: 'the engine said so', ...(reason === undefined ? {} : { reason }) });
  for (const kind of KINDS) {
    for (const recorded of [true, false]) {
      for (const reason of REASONS) {
        const label = `${kind}, recorded ${recorded}, reason ${reason ?? '(not given)'}`;
        add('error', `BroadcastOutcomeUnknownError message: ${label}`, () => unknownError(kind, recorded, reason).message);
        add('describe', `describeBroadcastOutcome, the error made in that language: ${label}`, () => shown(bo.describeBroadcastOutcome(unknownError(kind, recorded, reason))));
        const madeInEnglish = unknownError(kind, recorded, reason);
        add('describe', `describeBroadcastOutcome, the error made in English: ${label}`, () => shown(bo.describeBroadcastOutcome(madeInEnglish)));
        add('english', `broadcastOutcomeSentence: ${label}`, () => (reason === undefined ? bo.broadcastOutcomeSentence(kind, recorded) : bo.broadcastOutcomeSentence(kind, recorded, reason)));
      }
    }
  }
  const handedOptions = [['no options', []], ['{}', [{}]], ['listed true', [{ listed: true }]], ['listed false', [{ listed: false }]]];
  for (const [label, rest] of handedOptions) {
    add('error', `BroadcastAlreadyHandedOverError message: ${label}`, () => new bo.BroadcastAlreadyHandedOverError(H_TX, ...rest).message);
    add('describe', `describeBroadcastOutcome of BroadcastAlreadyHandedOverError: ${label}`, () => shown(bo.describeBroadcastOutcome(new bo.BroadcastAlreadyHandedOverError(H_TX, ...rest))));
  }
  for (const [label, pseudo] of [
    ['a plain object without listed', { name: 'BroadcastAlreadyHandedOverError' }],
    ['a plain object, listed false', { name: 'BroadcastAlreadyHandedOverError', listed: false }],
    ['a plain object, listed "no"', { name: 'BroadcastAlreadyHandedOverError', listed: 'no' }],
  ]) {
    add('describe', `describeBroadcastOutcome of ${label}`, () => shown(bo.describeBroadcastOutcome(pseudo)));
  }
  add('describe', "describeBroadcastOutcome of the engine's bare timeout", () => shown(bo.describeBroadcastOutcome(new BroadcastTimeoutError('eth_sendRawTransaction', BROADCAST_TIMEOUT_MS))));
  add('describe', "describeBroadcastOutcome of the engine's server error", () =>
    shown(bo.describeBroadcastOutcome(new BroadcastUnansweredError('eth_sendRawTransaction', 'server-error', 'HTTP 502', 502))));
  add('describe', "describeBroadcastOutcome of the engine's failed connection", () =>
    shown(bo.describeBroadcastOutcome(new BroadcastUnansweredError('eth_sendUserOperation', 'connection', 'fetch failed'))));
  add('describe', 'describeBroadcastOutcome of any other error', () => shown(bo.describeBroadcastOutcome(new Error('x'))));
  const base = { key: 'k1', dappName: 'Some dApp', network: CHAIN };
  for (const kind of KINDS) {
    for (const recorded of [true, false]) {
      for (const reason of REASONS.slice(1)) {
        const open = { kind, hash: kind === 'tx' ? H_TX : H_OP, recorded, reason };
        const views = kind === 'tx' ? ['eoa-transaction'] : ['batch', 'not-included'];
        for (const view of views) {
          for (const dappNotified of [true, false]) {
            add('wc-sent', `wcSentResult ${view}, open ${kind} recorded ${recorded} reason ${reason}, dApp notified ${dappNotified}`, () => {
              const r = wc.wcSentResult({ ...base, kind: view, txid: kind === 'tx' ? H_TX : null, userOpHash: kind === 'tx' ? null : H_OP, dappNotified, open });
              return `${r.title}\n${r.detail}`;
            });
          }
        }
      }
    }
  }
  const damagedDoc = () => JSON.stringify({ version: 1, records: [{ kind: 'tx', chain: CHAIN }] });
  add('pending', 'a write to a damaged pending list: the refusal\'s message', async () => {
    const store = memoryStore({ [pt.PENDING_TX_KEY]: damagedDoc() });
    try {
      await pt.forgetPendingTransaction({ chain: CHAIN, hash: H_TX }, store);
      return '(no refusal)';
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  });
  add('pending', 'forgetPendingRecordsOfSender on a damaged pending list: the outcome', async () => JSON.stringify(await pt.forgetPendingRecordsOfSender(memoryStore({ [pt.PENDING_TX_KEY]: damagedDoc() }), '0x' + '11'.repeat(20))));
  add('pending', 'removalPendingFailure of the read-only outcome (the notice after a removal)', async () => {
    const outcome = await pt.forgetPendingRecordsOfSender(memoryStore({ [pt.PENDING_TX_KEY]: damagedDoc() }), '0x' + '11'.repeat(20));
    const notice = pt.removalPendingFailure(outcome);
    return notice === null ? 'null' : `${notice.title}\n${notice.body}`;
  });
  add('pending', 'removalPendingFailure of an outcome made in English (the notice after a removal)', (() => {
    const made = pt.forgetPendingRecordsOfSender(memoryStore({ [pt.PENDING_TX_KEY]: damagedDoc() }), '0x' + '11'.repeat(20));
    return async () => {
      const notice = pt.removalPendingFailure(await made);
      return notice === null ? 'null' : `${notice.title}\n${notice.body}`;
    };
  })());
  return rows.map(([section, id, fn]) => [section, id, (lang) => inLanguage(i18n, lang, fn)]);
}

/** The nearest NAMED function around `node` (a declaration, a const, a property), or '(module)'. */
function enclosingName(node) {
  for (let p = node.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return p.name.getText(p.getSourceFile());
    if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
      let up = p.parent;
      while (up && (ts.isCallExpression(up) || ts.isParenthesizedExpression(up) || ts.isAsExpression(up))) up = up.parent;
      if (up && ts.isVariableDeclaration(up) && ts.isIdentifier(up.name)) return up.name.text;
      if (up && ts.isPropertyAssignment(up)) return up.name.getText(up.getSourceFile());
    }
  }
  return '(module)';
}

/**
 * The conditions a place sits under inside its function, outermost first:
 * for each `c ? a : b`, `c && a` and `if (c)` around it, `c` or `not c` (the
 * condition's text, normalized). A place shown on the other side of a
 * condition is a different row.
 */
function guardsOf(q, node) {
  const out = [];
  let child = node;
  for (let p = node.parent; p && !ts.isFunctionLike(p) && !ts.isSourceFile(p); child = p, p = p.parent) {
    if (ts.isConditionalExpression(p) && child !== p.condition) out.unshift(`${child === p.whenTrue ? '' : 'not '}${q.normalized(p.condition)}`);
    else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && child === p.right) out.unshift(q.normalized(p.left));
    else if (ts.isIfStatement(p) && child !== p.expression) out.unshift(`${child === p.thenStatement ? '' : 'not '}${q.normalized(p.expression)}`);
  }
  return out;
}

/** The function node named as enclosingName names it, for the subscription rule. */
function enclosingFunction(node) {
  for (let p = node.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return p;
    if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
      let up = p.parent;
      while (up && (ts.isCallExpression(up) || ts.isParenthesizedExpression(up) || ts.isAsExpression(up))) up = up.parent;
      if (up && (ts.isVariableDeclaration(up) || ts.isPropertyAssignment(up))) return p;
    }
  }
  return null;
}

/** Whether the body of `fn` itself (not a function nested in it) calls useI18n(). */
function callsUseI18n(fn) {
  let found = false;
  const visit = (n) => {
    if (found) return;
    if (n !== fn && (ts.isFunctionLike(n) || ts.isClassLike(n))) return;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'useI18n') found = true;
    ts.forEachChild(n, visit);
  };
  visit(fn);
  return found;
}

/** A literal parameter object of a t() call as a plain object, or null when any value is not a literal. */
function literalParams(node) {
  if (!node) return undefined;
  if (!ts.isObjectLiteralExpression(node)) return null;
  const out = {};
  for (const p of node.properties) {
    if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))) return null;
    if (ts.isStringLiteralLike(p.initializer)) out[p.name.text] = p.initializer.text;
    else if (ts.isNumericLiteral(p.initializer)) out[p.name.text] = Number(p.initializer.text);
    else return null;
  }
  return out;
}

/**
 * Every place in a .tsx file under src that shows a moved sentence: { rel,
 * within, key, form, line, node, name?, params? }. `form` is 't' (t('key'),
 * the form after the move), 'localized' (localize(NAME), tx(NAME) or
 * <T>{NAME}</T>), 'bare' ({NAME} as a JSX child, shown as it is, so English in
 * every language) or 'other' (any other use of a moved name, which the rules
 * cannot render and which fails the check).
 */
function displaySites(q) {
  const out = [];
  q.scanTree('src', (rel, sf) => {
    if (!rel.endsWith('.tsx')) return;
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 't' && n.arguments.length > 0 && ts.isStringLiteralLike(n.arguments[0]) && MOVED_KEYS.has(n.arguments[0].text)) {
        out.push({ rel, within: enclosingName(n), key: n.arguments[0].text, form: 't', line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, node: n, params: literalParams(n.arguments[1]) });
      } else if (ts.isIdentifier(n) && MOVED_BY_NAME.has(n.text)) {
        const p = n.parent;
        const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
        const m = MOVED_BY_NAME.get(n.text);
        const base = { rel, within: enclosingName(n), key: m.key, name: n.text, line, node: n };
        if (ts.isImportSpecifier(p)) {
          // the import itself shows nothing
        } else if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && ['localize', 'tx'].includes(p.expression.text) && p.arguments[0] === n) out.push({ ...base, form: 'localized' });
        else if (ts.isJsxExpression(p) && ts.isJsxElement(p.parent) && p.parent.openingElement.tagName.getText(sf) === 'T') out.push({ ...base, form: 'localized' });
        else if (ts.isJsxExpression(p) && (ts.isJsxElement(p.parent) || ts.isJsxFragment(p.parent))) out.push({ ...base, form: 'bare' });
        else out.push({ ...base, form: 'other' });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  });
  return out;
}

/** The screen rows: one per display site, numbered within its file, component and key. */
function screenRows(q, env, constants) {
  const sites = displaySites(q);
  const seen = new Map();
  return sites.map((s) => {
    const guards = guardsOf(q, s.node);
    const group = `${s.rel} › ${s.within}${guards.length > 0 ? ` › when ${guards.join(' and ')}` : ''} › ${s.key}`;
    const n = (seen.get(group) ?? 0) + 1;
    seen.set(group, n);
    const id = `${group} #${n}`;
    const render = (lang) => {
      if (s.form === 't') {
        if (s.params === null) return `(t() with parameters that are not literals, line ${s.line})`;
        return env.i18n.translateIn(lang, s.key, s.params);
      }
      const value = constants[s.name];
      if (typeof value !== 'string') return `(the constant ${s.name} is not loaded, line ${s.line})`;
      if (s.form === 'localized') return env.i18n.localizeIn(lang, value);
      if (s.form === 'bare') return value;
      return `(an unrecognised use of ${s.name}, line ${s.line})`;
    };
    return ['screen', id, async (lang) => render(lang), s];
  });
}

async function renderRows(rows) {
  const out = [];
  for (const [section, id, fn] of rows) out.push({ section, id, en: await fn('en'), es: await fn('es') });
  return out;
}

/** The values of the moved constants that the current tree still exports (none after the move). */
async function exportedConstants() {
  const out = {};
  for (const m of MOVED) {
    const mod = await import(`../${m.module}`);
    if (Object.hasOwn(mod, m.name)) out[m.name] = mod[m.name];
  }
  return out;
}

const REAL = { i18n: I, bo: bcast, wc: wcSent, pt: pending };

// ---------------------------------------------------------------------------
// --record: taken from the code before the move
// ---------------------------------------------------------------------------

if (recording) {
  const constants = await exportedConstants();
  const missing = MOVED.filter((m) => typeof constants[m.name] !== 'string').map((m) => m.name);
  if (missing.length > 0) {
    console.error(`--record reads the constants a move removes, so it runs on the code before the move; missing: ${missing.join(', ')}`);
    process.exit(1);
  }
  const notEqual = MOVED.filter((m) => appSource.catalogText(m.key, 'en', m.params) !== constants[m.name]).map((m) => m.name);
  if (notEqual.length > 0) {
    console.error(`a constant differs from its key's English: ${notEqual.join(', ')}`);
    process.exit(1);
  }
  const rows = await renderRows([...behaviourRows(REAL), ...screenRows(appSource, REAL, constants)]);
  const unrendered = rows.filter((r) => /^\((t\(\) with|the constant|an unrecognised)/.test(r.en));
  if (unrendered.length > 0) {
    console.error(`places that cannot be rendered: ${unrendered.map((r) => `${r.id}: ${r.en}`).join('; ')}`);
    process.exit(1);
  }
  const record = {
    _source:
      'Recorded by `node scripts/check-wallet-words.mjs --record` from the code before the moved constants were removed. constants: each moved constant\'s value (English, as the module exported it) and its key\'s Spanish with the same parameters; rows: every sentence the moved code renders, with the app\'s language set to English and to Spanish.',
    constants: Object.fromEntries(MOVED.map((m) => [m.name, { key: m.key, params: m.params ?? null, en: constants[m.name], es: appSource.catalogText(m.key, 'es', m.params) }])),
    rows,
  };
  mkdirSync(dirname(RECORD), { recursive: true });
  writeFileSync(RECORD, `${JSON.stringify(record, null, 1)}\n`);
  for (const r of rows) console.log(`[${r.section}] ${r.id}\n  en: ${JSON.stringify(r.en)}\n  es: ${JSON.stringify(r.es)}`);
  console.log(`\nrecorded ${MOVED.length} constants and ${rows.length} rows into ${RECORD}`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

const before = JSON.parse(readFileSync(RECORD, 'utf8'));
const recordedRows = new Map(before.rows.map((r) => [r.id, r]));
const SECTIONS = ['error', 'describe', 'english', 'wc-sent', 'pending', 'screen'];

/** For each section: the rows that differ from the record, and the ids missing or added. */
function compare(rows) {
  const out = Object.fromEntries(SECTIONS.map((s) => [s, []]));
  const ids = new Set(rows.map((r) => r.id));
  for (const r of rows) {
    const was = recordedRows.get(r.id);
    if (!was) out[r.section].push(`added: ${r.id}`);
    else if (was.en !== r.en || was.es !== r.es) {
      out[r.section].push(`${r.id}: ${was.en !== r.en ? `en ${JSON.stringify(was.en)} → ${JSON.stringify(r.en)}` : ''}${was.es !== r.es ? ` es ${JSON.stringify(was.es)} → ${JSON.stringify(r.es)}` : ''}`);
    }
  }
  for (const r of before.rows) if (!ids.has(r.id)) out[r.section].push(`missing: ${r.id}`);
  return out;
}

const SECTION_NAMES = {
  error: "the errors' messages (BroadcastOutcomeUnknownError, BroadcastAlreadyHandedOverError) for every kind, pending-list state, reason and option",
  describe: 'describeBroadcastOutcome for every outcome, the engine\'s bare errors and any other error, also for an error made before the language changed',
  english: 'broadcastOutcomeSentence (the English sentence wc-sent.ts shows and the inbox keeps) for every choice',
  'wc-sent': 'the WalletConnect sent view for every open outcome, view and notification state',
  pending: "the pending list's refusal on a damaged list: the error's message, the outcome and the notice after a removal",
  screen: 'every place a screen or component shows a moved sentence, grouped by component',
};

console.log('check-wallet-words: the moved constants');
{
  const constants = await exportedConstants();
  const stillExported = MOVED.filter((m) => Object.hasOwn(constants, m.name)).map((m) => `${m.module} ${m.name}`);
  check(`the ${MOVED.length} moved constants are exported by no module any more`, stillExported.length === 0, stillExported.join(', '));
  const named = [];
  appSource.scanTree('src', (rel) => {
    const ids = appSource.namesIn(rel).identifiers;
    for (const m of MOVED) if (ids.has(m.name)) named.push(`${rel} ${m.name}`);
  });
  check('…and no file under src names one of them (the sentence lives only in the string table)', named.length === 0, named.join(', '));
  const recordedNames = Object.keys(before.constants);
  check('the record holds exactly the moved constants', recordedNames.length === MOVED.length && MOVED.every((m) => recordedNames.includes(m.name)));
  const enBad = MOVED.filter((m) => appSource.catalogText(m.key, 'en', m.params) !== before.constants[m.name]?.en).map((m) => m.key);
  check('each moved key, with the parameters its constant had built in, is in English the constant\'s sentence byte for byte', enBad.length === 0, enBad.join(', '));
  const esBad = MOVED.filter((m) => appSource.catalogText(m.key, 'es', m.params) !== before.constants[m.name]?.es).map((m) => m.key);
  check('…and in Spanish the sentence it was before the move', esBad.length === 0, esBad.join(', '));
}

console.log('check-wallet-words: every moved sentence, rendered in English and in Spanish, against the record');
const renderedNow = await renderRows([...behaviourRows(REAL), ...screenRows(appSource, REAL, {})]);
{
  const diff = compare(renderedNow);
  for (const s of SECTIONS) {
    const count = renderedNow.filter((r) => r.section === s).length;
    check(`${SECTION_NAMES[s]}: ${count} rows, each as recorded in English and in Spanish`, diff[s].length === 0 && count > 0, diff[s].slice(0, 4).join(' | '));
  }
  const errorRows = renderedNow.filter((r) => r.section === 'error');
  check("an error's message is English whatever the language was when the error was made (as the constant was)", errorRows.length > 0 && errorRows.every((r) => r.en === r.es), errorRows.filter((r) => r.en !== r.es).map((r) => r.id).slice(0, 3).join(', '));
}

console.log('check-wallet-words: a change of language re-renders every place that shows a moved sentence');
{
  const sites = displaySites(appSource);
  const tSites = sites.filter((s) => s.form === 't');
  const unsubscribed = tSites.filter((s) => {
    const fn = enclosingFunction(s.node);
    return fn === null || !callsUseI18n(fn);
  });
  check(`each of the ${tSites.length} places that show a moved sentence through t() is in a component that calls useI18n() itself`,
    tSites.length > 0 && unsubscribed.length === 0, unsubscribed.map((s) => `${s.rel}:${s.line} ${s.within}`).join(', '));
  const otherForms = sites.filter((s) => s.form !== 't');
  check('no place shows a moved sentence in another way (from a constant, or a t() whose parameters are not literals)',
    otherForms.length === 0 && tSites.every((s) => s.params !== null), otherForms.map((s) => `${s.rel}:${s.line} ${s.name}`).join(', '));
}

// ---------------------------------------------------------------------------
// Mutants
// ---------------------------------------------------------------------------

console.log('check-wallet-words: mutants');
const MUTANTS = join(HERE, `.mutants-wallet-words-${process.pid}`);
process.on('exit', () => rmSync(MUTANTS, { recursive: true, force: true }));
let mutantNo = 0;

/** The modules of a mutant: `files` maps a module ('src/…') to its [from, to] pairs; the i18n tables and accessor are copied when a table is mutated. */
async function mutantEnv(files) {
  mutantNo += 1;
  const prefix = `m${mutantNo}`;
  const write = (rel, links = {}) => writeModuleCopies({ root: APP, dir: MUTANTS, prefix, rel, pairs: files[rel] ?? [], links }).url;
  const tablesMutated = Boolean(files['src/i18n/en.ts'] || files['src/i18n/es.ts']);
  let i18nUrl = null;
  if (tablesMutated) {
    const links = {};
    if (files['src/i18n/en.ts']) links['./en.ts'] = write('src/i18n/en.ts');
    if (files['src/i18n/es.ts']) links['./es.ts'] = write('src/i18n/es.ts');
    i18nUrl = write('src/i18n/index.ts', links);
  }
  const i18nLink = i18nUrl ? { '../i18n/index.ts': i18nUrl } : {};
  const ptUrl = files[PT] || i18nUrl ? write(PT, i18nLink) : null;
  const boUrl = write(BO, { ...i18nLink, ...(ptUrl ? { './pending-transactions.ts': ptUrl } : {}) });
  const wcUrl = writeModuleCopies({ root: APP, dir: MUTANTS, prefix, rel: 'src/wallet/wc-sent.ts', links: { './broadcast-outcome.ts': boUrl } }).url;
  return {
    i18n: i18nUrl ? await import(i18nUrl) : I,
    bo: await import(boUrl),
    wc: await import(wcUrl),
    pt: ptUrl ? await import(ptUrl) : pending,
  };
}

/** Runs one mutant: `build` returns the rows rendered by the mutant; caught when a named section differs from the record. */
async function mutant(label, sections, build) {
  let rows;
  try {
    rows = await build();
  } catch (e) {
    check(`mutant could be built: ${label}`, false, e instanceof Error ? e.message : String(e));
    return;
  }
  const diff = compare(rows);
  const caughtBy = sections.filter((s) => diff[s].length > 0);
  check(`mutant caught: ${label} (by the rows of: ${sections.join(', ')})`, caughtBy.length === sections.length, `differences: ${SECTIONS.map((s) => `${s} ${diff[s].length}`).join(', ')}`);
}

const renderEnv = async (env, q = appSource) => renderRows([...behaviourRows(env), ...screenRows(q, env, {})]);
const enText = (key) => appSource.catalogText(key, 'en');
const esText = (key) => appSource.catalogText(key, 'es');
/** A pair that changes one word of an entry in a table's source: the entry's text with its first word of four or more letters doubled. */
function oneWord(table, key) {
  const text = table === 'en' ? enText(key) : esText(key);
  const word = /[A-Za-zÀ-ÿ]{4,}/.exec(text)[0];
  return [`'${key}': `, `'${key}': ${JSON.stringify(text.replace(word, `${word} ${word}`))} || `];
}

await mutant('one word of a moved sentence changed in English (broadcast.tx.unknown)', ['error', 'describe', 'english', 'wc-sent'], async () => {
  const [from, to] = oneWord('en', 'broadcast.tx.unknown');
  return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
});
await mutant('one word of a moved sentence changed in Spanish (pending.replace.cancelExplainer)', ['screen'], async () => {
  const [from, to] = oneWord('es', 'pending.replace.cancelExplainer');
  return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
});
await mutant('one word of a moved sentence changed in Spanish (broadcast.userop.open)', ['describe'], async () => {
  const [from, to] = oneWord('es', 'broadcast.userop.open');
  return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
});

await mutant('the selector swaps the listed and the unlisted sentence of a timed-out transaction', ['error', 'describe', 'english', 'wc-sent'], async () =>
  renderEnv(await mutantEnv({ [BO]: [["? { key: 'broadcast.tx.unknown', params: { seconds: WAIT_SECONDS, poll: POLL_SECONDS } }\n      : { key: 'broadcast.tx.unknownUnlisted', params: { seconds: WAIT_SECONDS } }", "? { key: 'broadcast.tx.unknownUnlisted', params: { seconds: WAIT_SECONDS } }\n      : { key: 'broadcast.tx.unknown', params: { seconds: WAIT_SECONDS, poll: POLL_SECONDS } }"]] })));
await mutant('the selector drops the parameters of the sentence of a timed-out operation', ['error', 'describe', 'english', 'wc-sent'], async () =>
  renderEnv(await mutantEnv({ [BO]: [["{ key: 'broadcast.userop.unknown', params: { seconds: WAIT_SECONDS } }", "{ key: 'broadcast.userop.unknown' }"]] })));
await mutant("an error's message, and the English sentence of wc-sent.ts, in the active language (t) instead of English", ['error', 'english', 'wc-sent'], async () =>
  renderEnv(await mutantEnv({ [BO]: [["  return translateIn('en', wording.key, wording.params);", '  return t(wording.key, wording.params);']] })));
await mutant('BroadcastOutcomeUnknownError without its default reason (args.reason dropped)', ['error'], async () =>
  renderEnv(await mutantEnv({ [BO]: [["const reason = args.reason ?? 'timeout';", 'const reason = args.reason as BroadcastOutcomeReason;']] })));
await mutant("broadcastOutcomeSentence without its default reason", ['english'], async () =>
  renderEnv(await mutantEnv({ [BO]: [["export function broadcastOutcomeSentence(\n  kind: BroadcastKind,\n  recorded: boolean,\n  reason: BroadcastOutcomeReason = 'timeout',", 'export function broadcastOutcomeSentence(\n  kind: BroadcastKind,\n  recorded: boolean,\n  reason?: BroadcastOutcomeReason,']] })));
await mutant('BroadcastAlreadyHandedOverError ignores its listed option', ['error', 'describe'], async () =>
  renderEnv(await mutantEnv({ [BO]: [['const listed = options.listed !== false;', 'const listed = true;']] })));
await mutant("the pending list's refusal in the active language (t) instead of English", ['pending'], async () =>
  renderEnv(await mutantEnv({ [PT]: [["const pendingReadOnlyMessage = (): string => translateIn('en', 'pending.unreadable');", "const pendingReadOnlyMessage = (): string => t('pending.unreadable');"]] })));

{
  const PTX = 'src/components/PendingTransactions.tsx';
  const text = appSource.text(PTX);
  const swap = "{cancel ? t('pending.replace.cancelExplainer') : t('pending.replace.speedUpExplainer')}";
  await mutant('a screen shows the speed-up explainer for a cancellation', ['screen'], async () => {
    if (!text.includes(swap)) throw new Error(`mutation anchor not found in ${PTX}: ${swap}`);
    const q = createSourceQuery({ overlay: { [PTX]: text.replace(swap, "{cancel ? t('pending.replace.speedUpExplainer') : t('pending.replace.cancelExplainer')}") } });
    return renderEnv(REAL, q);
  });
  await mutant('a screen drops one place that shows a moved sentence', ['screen'], async () => {
    const one = "<Text style={[styles.muted, { color: theme.textMuted }]}>{t('pending.replace.spendingNote')}</Text>";
    if (!text.includes(one)) throw new Error(`mutation anchor not found in ${PTX}: ${one}`);
    const q = createSourceQuery({ overlay: { [PTX]: text.replace(one, '') } });
    return renderEnv(REAL, q);
  });
  const hook = '  const theme = useTheme();\n  useI18n();\n  const { evmChain } = usePrefs();';
  try {
    if (!text.includes(hook)) throw new Error(`mutation anchor not found in ${PTX}: the useI18n() call of ReplacementConfirm`);
    const q = createSourceQuery({ overlay: { [PTX]: text.replace(hook, '  const theme = useTheme();\n  const { evmChain } = usePrefs();') } });
    const unsubscribed = displaySites(q).filter((s) => s.form === 't' && !callsUseI18n(enclosingFunction(s.node)));
    check('mutant caught: a component that shows a moved sentence through t() without calling useI18n() (ReplacementConfirm)', unsubscribed.length > 0);
  } catch (e) {
    check('mutant could be built: ReplacementConfirm without useI18n()', false, e instanceof Error ? e.message : String(e));
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
