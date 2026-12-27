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
//      parameters the constant had built in). The one exception is KEPT
//      below: a constant that a script this suite may not change reads by
//      its name stays exported, its value made from the table in English
//      whatever the app's language, and no other file under src names it;
//   2. the wallet modules' behaviour: every sentence the moved code hands on
//      (an error's message, a describer's title and detail, the English
//      sentence wc-sent.ts puts in a WalletConnect view and the inbox, the
//      pending list's refusals, the off-line signing describer's titles and
//      the smart-account request's caption) for every choice it makes, each
//      rendered with the app's language set to English and to Spanish,
//      equals the record; a title that a screen keeps in its state and shows
//      as it is also has rows made in one language and shown in the other;
//   3. the screens: every place in a .tsx file that shows a moved sentence
//      (t('key'), or before the move localize(CONSTANT), tx(CONSTANT),
//      <T>{CONSTANT}</T> or the bare constant), grouped by the component that
//      shows it and by what receives it (a Text, a <T>, a WarningBox, a
//      Button's title, a cardLink's hint, a longer text, ...; a receiver that
//      translates an English entry again is rendered so), renders in English
//      and in Spanish what the record says, and no such place is added or
//      lost;
//   4. the language can change while the app runs: the component that shows
//      a moved sentence through t() (the nearest function whose name starts
//      with a capital letter; a render helper inside it runs in its render)
//      calls useI18n() itself, so a change of language re-renders it as the
//      <T> element or the translating receiver it replaced re-rendered
//      itself; and an error's message stays English whatever the language
//      was when the error was made, as the constant was.
//
// The record is rewritten only by `node scripts/check-wallet-words.mjs
// --record`, run on the code BEFORE a move (it reads the constants that a
// move removes; the constants of an earlier move, already gone, are taken
// from the record as it stands, and every row the record already holds must
// come out of the new recording unchanged); it prints every row it writes.
// After a deliberate rewording of a moved sentence (in English or in Spanish)
// the record must be taken again from the reworded tree and the change named
// in its review.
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
const coldSign = await import('../src/wallet/cold-signing.ts');
const coldAa = await import('../src/wallet/cold-aa.ts');
const delegation = await import('../src/wallet/delegation.ts');

const WAIT = Math.round(BROADCAST_TIMEOUT_MS / 1000);
const POLL = Math.round(pending.PENDING_POLL_MS / 1000);
const BO = 'src/wallet/broadcast-outcome.ts';
const PT = 'src/wallet/pending-transactions.ts';
const CS = 'src/wallet/cold-signing.ts';
const CA = 'src/wallet/cold-aa.ts';
const DL = 'src/wallet/delegation.ts';
// The delegate's short address as the upgrade explanation names it.
const DELEGATE_SHORT = delegation.shortDelegate(delegation.WALLET_7702_DELEGATE);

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
  [CS, 'COLD_SIGN_CHOICE_TITLE', 'home.link.coldSign'],
  [CS, 'COLD_SIGN_SCREEN_TITLE', 'home.link.coldSign'],
  [CS, 'COLD_SIGN_LINK_HINT', 'home.link.coldSign.hint'],
  [CS, 'COLD_SIGN_QR_CONTENTS', 'coldSign.qrContents'],
  [CS, 'COLD_SIGN_CHECK_ON_SIGNER', 'coldSign.checkOnSigner'],
  [CS, 'COLD_SIGN_FORMAT_NOTE', 'coldSign.format'],
  [CS, 'COLD_SIGN_SCAN_NOTE', 'coldSign.scanNote'],
  [CS, 'COLD_SIGN_REVIEW_AGAIN_NOTE', 'coldSign.keptWhileOpen'],
  [CS, 'COLD_SIGN_SHOW_BUTTON', 'coldSign.show'],
  [CS, 'COLD_SIGN_SCAN_BUTTON', 'coldSign.scanSignature'],
  [CS, 'COLD_SIGN_CHECK_PASTED_BUTTON', 'coldSign.checkPasted'],
  [CS, 'COLD_SIGN_BROADCAST_BUTTON', 'coldSign.broadcast'],
  [CS, 'COLD_SIGN_SCAN_RATIONALE', 'coldAa.scanRationale'],
  [CS, 'COLD_SIGN_QR_TOO_LARGE', 'coldSign.tooLarge'],
  [CA, 'COLD_AA_REQUEST_CAPTION', 'coldAa.requestCaption'],
  [CA, 'COLD_AA_NOT_SENT_TITLE', 'sessions.notSent'],
  [CA, 'COLD_AA_SWITCH_LABEL', 'coldAa.switch'],
  [CA, 'COLD_AA_SWITCH_HINT', 'coldAa.switch.hint'],
  [CA, 'COLD_AA_ACCOUNT_NOTE', 'coldAa.accountNote'],
  [CA, 'COLD_AA_PAYMASTER_NOT_USED_NOTE', 'coldAa.paymasterNotUsed'],
  [CA, 'COLD_AA_OWNER_ROW_LABEL', 'coldAa.ownerRow'],
  [CA, 'COLD_AA_ESTIMATE_PASSED', 'send.aa.estimatePassed'],
  [CA, 'COLD_AA_QR_CONTENTS', 'coldAa.qrContents'],
  [CA, 'COLD_AA_CHECK_ON_SIGNER', 'coldAa.checkOnSigner'],
  [CA, 'COLD_AA_FORMAT_NOTE', 'coldAa.formatNote'],
  [CA, 'COLD_AA_FEES_FIXED_NOTE', 'coldAa.feesFixed'],
  [CA, 'COLD_AA_SCAN_NOTE', 'coldAa.scanNote'],
  [CA, 'COLD_AA_REVIEW_AGAIN_NOTE', 'coldAa.reviewAgain'],
  [CA, 'COLD_AA_SUBMIT_BUTTON', 'coldAa.submit'],
  [CA, 'COLD_AA_SCAN_RATIONALE', 'coldAa.scanRationale'],
  [DL, 'PENDING_UPGRADE_UNAVAILABLE_WARNING', 'upgrade.pendingNotDeployed'],
  [DL, 'UPGRADE_EXPLANATION', 'upgrade.explanation.addressStays', { contract: DELEGATE_SHORT }],
  [DL, 'UPGRADE_RECEIVE_NOTE', 'delegation.receiveNote'],
  [DL, 'SET_CODE_WARNING', 'delegation.setCodeWarning'],
  [DL, 'SET_CODE_NO_SIMULATION_NOTE', 'upgrade.noSimulation.upgrade'],
  [DL, 'REVOKE_NO_SIMULATION_NOTE', 'upgrade.noSimulation.revoke'],
  [DL, 'REVOKE_NOTE', 'upgrade.revokeNote'],
  [DL, 'FOREIGN_DELEGATE_WARNING', 'home.delegation.foreign'],
].map(([module, name, key, params]) => ({ module, name, key, params }));
const MOVED_BY_NAME = new Map(MOVED.map((m) => [m.name, m]));
const MOVED_KEYS = new Set(MOVED.map((m) => m.key));

// The moved constants that stay exported under their name, each with the
// reason. Such a constant is made from the table (translateIn('en', key)), so
// its English is written once; no other file under src names it, and every
// screen shows the key through t().
const KEPT = new Map([
  ['COLD_SIGN_QR_TOO_LARGE', 'scripts/testnet/cold-signer.mjs reads cs.COLD_SIGN_QR_TOO_LARGE as the message of the error it throws, and no change is made to a script under scripts/testnet that cannot be run to check it'],
]);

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
  coldRows(env, add);
  add('upgrade', 'upgradeExplanationText (the Upgrade screen\'s explanation)', () => env.dl.upgradeExplanationText());
  return rows.map(([section, id, fn]) => [section, id, (lang) => inLanguage(i18n, lang, fn)]);
}

/** An error whose name is `name`, as the engine's and readiness's classes make it (describeColdAaError reads the name). */
const named = (name, message) => Object.assign(new Error(message), { name });

/**
 * The rows of the off-line signing modules: describeColdAaError's result for
 * each kind of error at each stage (made with the app in the row's language;
 * and, because ColdSignScreen keeps the title in its state and shows it as it
 * is, made with the app in Spanish and in English and shown unchanged after a
 * change of language), the smart-account request's caption as handed on and
 * as PayloadQr shows it, and the constant kept for a script.
 */
function coldRows(env, add) {
  const { i18n, ca, cs } = env;
  const errors = [
    ['a refusal of this module (ColdAaRefusedError)', () => new ca.ColdAaRefusedError('the refusal said so')],
    ["the engine's refusal (ColdUserOpRefusedError)", () => named('ColdUserOpRefusedError', 'the engine refused')],
    ['a signature that does not check (ExternalSignatureError)', () => named('ExternalSignatureError', 'the signature does not check')],
    ['a feature refused on this network (FeatureNotAllowedError)', () => named('FeatureNotAllowedError', 'not on this network')],
    ['any other error', () => new Error('something else went wrong')],
  ];
  const shownCold = (d) => `${d.title}\n${d.detail}\nback: ${d.back}`;
  for (const [label, make] of errors) {
    for (const stage of ['quote', 'prepare', 'submit']) {
      add('cold', `describeColdAaError: ${label}, stage ${stage}`, () => shownCold(ca.describeColdAaError(make(), stage, { deployed: false })));
      for (const madeIn of ['es', 'en']) {
        add('cold', `ColdSignScreen's error title, made with the app in ${madeIn === 'es' ? 'Spanish' : 'English'} and shown as kept: ${label}, stage ${stage}`, () =>
          inLanguage(i18n, madeIn, () => ca.describeColdAaError(make(), stage, { deployed: false }).title));
      }
    }
  }
  for (const [index, total] of [[0, 1], [0, 3], [2, 3]]) {
    add('cold', `coldAaQrPartCaption(${index}, ${total}) as handed on`, () => ca.coldAaQrPartCaption(index, total));
    add('cold', `coldAaQrPartCaption(${index}, ${total}) as PayloadQr shows it (it translates an English entry)`, () => i18n.localizeIn(i18n.activeLanguage(), ca.coldAaQrPartCaption(index, total)));
  }
  add('cold', 'COLD_SIGN_QR_TOO_LARGE, kept for scripts/testnet/cold-signer.mjs', () => cs.COLD_SIGN_QR_TOO_LARGE);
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

/** The name a function node is known by (a declaration, a const, a property), or null for an unnamed callback. */
function functionName(p) {
  if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return p.name.getText(p.getSourceFile());
  if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
    let up = p.parent;
    while (up && (ts.isCallExpression(up) || ts.isParenthesizedExpression(up) || ts.isAsExpression(up))) up = up.parent;
    if (up && ts.isVariableDeclaration(up) && ts.isIdentifier(up.name)) return up.name.text;
    if (up && ts.isPropertyAssignment(up)) return up.name.getText(up.getSourceFile());
  }
  return null;
}

/**
 * The component a place is rendered by, for the subscription rule: the
 * nearest enclosing function whose name starts with a capital letter. A
 * lower-case render helper inside it (Home's cardLink and renderChainCard)
 * and an unnamed callback run within that component, so its useI18n() is
 * the one that re-renders them.
 */
function componentOf(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (!ts.isFunctionLike(p)) continue;
    const name = functionName(p);
    if (name !== null && /^[A-Z]/.test(name)) return p;
  }
  return null;
}

/** Whether the body of `fn` itself (not a function nested in it) calls useI18n(). */
function callsUseI18n(fn) {
  if (!fn) return false;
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
 * What receives the text a place hands on, and what it shows of it:
 * { label, show } where `show(i18n, lang, text)` is the text on the screen,
 * or null when the receiver is not one these rules know (the place then
 * fails). `label` is part of the row's id: empty for a <Text> or <T> child,
 * else the receiver's name. The receivers, as their components are written:
 *  - a <Text> child is shown as it is; a <T> child is translated when it is
 *    exactly an English entry (i18n/T.tsx), and so is the one string child
 *    of a <WarningBox> (ui/WarningBox.tsx);
 *  - Button's title, accessibilityLabel and accessibilityHint are translated
 *    when exactly an English entry (ui/Button.tsx); Switch's and Pressable's
 *    accessibility props are React Native's own, shown as given;
 *  - InfoRow's label is translated by the shared one (components/
 *    RecoveryViews.tsx), shown as given by a file's own InfoRow;
 *  - ColdSignScanButton's title goes to its Button's title and, while a
 *    multi-part code is half read, into t('coldSign.scanNextOf', { title })
 *    as the Button's spoken label; its rationale is shown as given by
 *    QrScanner; ColdSignPayloadQr's caption is handed on as it is (with the
 *    smart-account kind it is not shown: that kind builds its own caption,
 *    coldAaQrPartCaption, which the 'cold' rows render);
 *  - Home's cardLink translates its text (<T>) and its hint (localize);
 *  - a piece of a longer text (a template or a `+`) and a screen title set
 *    through navigation.setOptions are shown as they are.
 */
function receiverOf(sf, node) {
  const translated = (i18n, lang, text) => i18n.localizeIn(lang, text);
  const asIs = (_i18n, _lang, text) => text;
  const unknown = (what) => ({ label: ` › (an unknown receiver: ${what})`, show: null });
  let child = node;
  let p = node.parent;
  while (p && (ts.isParenthesizedExpression(p) || (ts.isConditionalExpression(p) && child !== p.condition) ||
    (ts.isBinaryExpression(p) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(p.operatorToken.kind) && child === p.right))) {
    child = p;
    p = p.parent;
  }
  if (!p) return unknown('the module');
  if (ts.isJsxExpression(p) && ts.isJsxElement(p.parent)) {
    const tag = p.parent.openingElement.tagName.getText(sf);
    const only = p.parent.children.filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces)).length === 1;
    if (tag === 'Text') return { label: '', show: asIs };
    if (tag === 'T') return { label: '', show: translated };
    if (tag === 'WarningBox' && only) return { label: ' › <WarningBox>', show: translated };
    return unknown(`a child of <${tag}>`);
  }
  if (ts.isJsxExpression(p) && ts.isJsxAttribute(p.parent)) {
    const element = p.parent.parent.parent;
    const tag = element.tagName.getText(sf);
    const attr = p.parent.name.getText(sf);
    const label = ` › <${tag} ${attr}>`;
    if (tag === 'Button' && ['title', 'accessibilityLabel', 'accessibilityHint'].includes(attr)) return { label, show: translated };
    if ((tag === 'Switch' || tag === 'Pressable') && ['accessibilityLabel', 'accessibilityHint'].includes(attr)) return { label, show: asIs };
    if (tag === 'InfoRow' && attr === 'label') {
      const own = sf.statements.some((s) => ts.isFunctionDeclaration(s) && s.name?.text === 'InfoRow');
      return own ? { label: ` › <InfoRow label> (this file's own InfoRow)`, show: asIs } : { label, show: translated };
    }
    if (tag === 'ColdSignScanButton' && attr === 'title') {
      return {
        label,
        show: (i18n, lang, text) => `${i18n.localizeIn(lang, text)}\n[spoken while a code is half read] ${i18n.localizeIn(lang, i18n.translateIn(lang, 'coldSign.scanNextOf', { title: text }))}`,
      };
    }
    if (tag === 'ColdSignScanButton' && attr === 'rationale') return { label, show: asIs };
    if (tag === 'ColdSignPayloadQr' && attr === 'caption') {
      const kind = element.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'kind');
      if (kind?.initializer?.getText(sf) === '{COLD_AA_QR_KIND}') return { label: `${label} (handed on; the smart-account kind shows its own caption)`, show: asIs };
      return unknown('a caption of the regular kind');
    }
    return unknown(`<${tag} ${attr}>`);
  }
  if (ts.isTemplateSpan(p) || (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.PlusToken)) return { label: ' › in a longer text', show: asIs };
  if (ts.isPropertyAssignment(p) && p.name.getText(sf) === 'title' && ts.isObjectLiteralExpression(p.parent) && ts.isCallExpression(p.parent.parent) &&
    /\.setOptions$/.test(p.parent.parent.expression.getText(sf))) {
    return { label: ' › the screen title (navigation.setOptions)', show: asIs };
  }
  if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === 'cardLink') {
    const at = p.arguments.indexOf(child);
    if (at === 1) return { label: ' › cardLink text', show: translated };
    if (at === 3) return { label: ' › cardLink hint', show: translated };
  }
  return unknown(ts.SyntaxKind[p.kind]);
}

/**
 * Every place in a .tsx file under src that shows a moved sentence: { rel,
 * within, key, form, line, node, receiver, name?, params? }. `form` is 't'
 * (t('key'), the form after the move), 'localized' (localize(NAME) or
 * tx(NAME)) or 'bare' (NAME handed on as it is); `receiver` is what receives
 * the text (receiverOf). A place whose receiver is unknown fails the check.
 */
function displaySites(q) {
  const out = [];
  q.scanTree('src', (rel, sf) => {
    if (!rel.endsWith('.tsx')) return;
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 't' && n.arguments.length > 0 && ts.isStringLiteralLike(n.arguments[0]) && MOVED_KEYS.has(n.arguments[0].text)) {
        out.push({ rel, within: enclosingName(n), key: n.arguments[0].text, form: 't', line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, node: n, receiver: receiverOf(sf, n), params: literalParams(n.arguments[1]) });
      } else if (ts.isIdentifier(n) && MOVED_BY_NAME.has(n.text)) {
        const p = n.parent;
        const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
        const m = MOVED_BY_NAME.get(n.text);
        const base = { rel, within: enclosingName(n), key: m.key, name: n.text, line, node: n };
        if (ts.isImportSpecifier(p)) {
          // the import itself shows nothing
        } else if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && ['localize', 'tx'].includes(p.expression.text) && p.arguments[0] === n) out.push({ ...base, form: 'localized', receiver: receiverOf(sf, p) });
        else out.push({ ...base, form: 'bare', receiver: receiverOf(sf, n) });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  });
  return out;
}

/** The screen rows: one per display site, numbered within its file, component, receiver and key. */
function screenRows(q, env, constants) {
  const sites = displaySites(q);
  const seen = new Map();
  return sites.map((s) => {
    const guards = guardsOf(q, s.node);
    const group = `${s.rel} › ${s.within}${guards.length > 0 ? ` › when ${guards.join(' and ')}` : ''}${s.receiver.label} › ${s.key}`;
    const n = (seen.get(group) ?? 0) + 1;
    seen.set(group, n);
    const id = `${group} #${n}`;
    const handed = (lang) => {
      if (s.form === 't') {
        if (s.params === null) return `(t() with parameters that are not literals, line ${s.line})`;
        return env.i18n.translateIn(lang, s.key, s.params);
      }
      const value = constants[s.name];
      if (typeof value !== 'string') return `(the constant ${s.name} is not loaded, line ${s.line})`;
      return s.form === 'localized' ? env.i18n.localizeIn(lang, value) : value;
    };
    const render = (lang) => {
      if (s.receiver.show === null) return `(an unrecognised use of ${s.name ?? s.key}, line ${s.line})`;
      const text = handed(lang);
      return text.startsWith('(') && / line \d+\)$/.test(text) ? text : s.receiver.show(env.i18n, lang, text);
    };
    return ['screen', id, async (lang) => render(lang), s];
  });
}

async function renderRows(rows) {
  const out = [];
  for (const [section, id, fn] of rows) out.push({ section, id, en: await fn('en'), es: await fn('es') });
  return out;
}

const MODULES = { [BO]: bcast, [PT]: pending, [CS]: coldSign, [CA]: coldAa, [DL]: delegation };

/** The values of the moved constants that the modules in `modules` export (after the move: only those KEPT). */
function exportedConstants(modules = MODULES) {
  const out = {};
  for (const m of MOVED) {
    const mod = modules[m.module];
    if (mod && Object.hasOwn(mod, m.name)) out[m.name] = mod[m.name];
  }
  return out;
}

/** The moved constants that `modules` still export and are not KEPT, as "module NAME". */
function exportedOutsideKept(modules = MODULES) {
  const constants = exportedConstants(modules);
  return MOVED.filter((m) => Object.hasOwn(constants, m.name) && !KEPT.has(m.name)).map((m) => `${m.module} ${m.name}`);
}

const REAL = { i18n: I, bo: bcast, wc: wcSent, pt: pending, cs: coldSign, ca: coldAa, dl: delegation };

// ---------------------------------------------------------------------------
// --record: taken from the code before the move
// ---------------------------------------------------------------------------

if (recording) {
  // The constants an earlier move removed are taken from the record as it stands (they were recorded from the code
  // before that move); every other one is read from the code, which must still export it.
  let previous = null;
  try {
    previous = JSON.parse(readFileSync(RECORD, 'utf8'));
  } catch {
    previous = null;
  }
  const constants = exportedConstants();
  const fromRecord = MOVED.filter((m) => typeof constants[m.name] !== 'string' && typeof previous?.constants?.[m.name]?.en === 'string');
  for (const m of fromRecord) constants[m.name] = previous.constants[m.name].en;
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
  // Every row the record already holds must come out of this recording unchanged, in English and in Spanish.
  if (previous) {
    const now = new Map(rows.map((r) => [r.id, r]));
    const changed = previous.rows.filter((r) => { const n = now.get(r.id); return !n || n.section !== r.section || n.en !== r.en || n.es !== r.es; });
    if (changed.length > 0) {
      console.error(`rows of the record as it stands that this recording would change or lose: ${changed.map((r) => r.id).join('; ')}`);
      process.exit(1);
    }
    console.log(`the record's ${previous.rows.length} rows come out unchanged; ${fromRecord.length} constants taken from it (${fromRecord.map((m) => m.name).join(', ')})`);
  }
  const constantEntry = (m) =>
    previous?.constants?.[m.name] && fromRecord.includes(m)
      ? previous.constants[m.name]
      : { key: m.key, params: m.params ?? null, en: constants[m.name], es: appSource.catalogText(m.key, 'es', m.params) };
  const record = {
    _source:
      'Recorded by `node scripts/check-wallet-words.mjs --record` from the code before the moved constants were removed. constants: each moved constant\'s value (English, as the module exported it) and its key\'s Spanish with the same parameters; rows: every sentence the moved code renders, with the app\'s language set to English and to Spanish.',
    constants: Object.fromEntries(MOVED.map((m) => [m.name, constantEntry(m)])),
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
const SECTIONS = ['error', 'describe', 'english', 'wc-sent', 'pending', 'cold', 'upgrade', 'screen'];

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
  cold: "the off-line signing modules: describeColdAaError for every kind of error and stage, ColdSignScreen's kept error title made in one language and shown in the other, the smart-account request's caption, the constant kept for a script",
  upgrade: "the Upgrade screen's explanation (upgradeExplanationText)",
  screen: 'every place a screen or component shows a moved sentence, grouped by component and receiver',
};

/** The places under src that name a moved constant, as "file NAME"; a KEPT constant may be named in its own module only. */
function namedInSrc(q) {
  const named = [];
  q.scanTree('src', (rel) => {
    const ids = q.namesIn(rel).identifiers;
    for (const m of MOVED) if (ids.has(m.name) && !(KEPT.has(m.name) && rel === m.module)) named.push(`${rel} ${m.name}`);
  });
  return named;
}

/**
 * The KEPT constants as a fresh load of their module gives them with the
 * app's language set to Spanish before the load: { name: value }. A constant
 * made from the table must still be English (translateIn('en', ...)).
 */
async function keptLoadedInSpanish(pairs = {}) {
  mutantNo += 1;
  const prefix = `k${mutantNo}`;
  const i18nUrl = writeModuleCopies({ root: APP, dir: MUTANTS, prefix, rel: 'src/i18n/index.ts' }).url;
  const i18n = await import(i18nUrl);
  i18n.setActiveLanguage('es');
  const out = {};
  for (const [name] of KEPT) {
    const m = MOVED_BY_NAME.get(name);
    const url = writeModuleCopies({ root: APP, dir: MUTANTS, prefix, rel: m.module, pairs: pairs[m.module] ?? [], links: { '../i18n/index.ts': i18nUrl } }).url;
    out[name] = (await import(url))[name];
  }
  return out;
}

const MUTANTS = join(HERE, `.mutants-wallet-words-${process.pid}`);
process.on('exit', () => rmSync(MUTANTS, { recursive: true, force: true }));
let mutantNo = 0;

console.log('check-wallet-words: the moved constants');
{
  const stillExported = exportedOutsideKept();
  check(`the ${MOVED.length - KEPT.size} moved constants outside the kept list are exported by no module any more`, stillExported.length === 0, stillExported.join(', '));
  const named = namedInSrc(appSource);
  check('…and no file under src names a moved constant (the sentence lives only in the string table; a kept one only in its own module)', named.length === 0, named.join(', '));
  const kept = exportedConstants();
  const keptBad = [...KEPT.keys()].filter((name) => kept[name] !== before.constants[name]?.en || typeof KEPT.get(name) !== 'string' || KEPT.get(name).length < 20);
  check(`the ${KEPT.size} constant(s) kept for a script (${[...KEPT.keys()].join(', ')}) stay exported, each with its reason, with the English it had`, keptBad.length === 0, keptBad.join(', '));
  try {
    const loaded = await keptLoadedInSpanish();
    const notEnglish = [...KEPT.keys()].filter((name) => loaded[name] !== before.constants[name]?.en);
    check('…and each is English even when its module is loaded with the app in Spanish (made with translateIn(\'en\', ...))', notEnglish.length === 0, notEnglish.join(', '));
  } catch (e) {
    check('…a kept constant could be loaded with the app in Spanish', false, e instanceof Error ? e.message : String(e));
  }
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
    const fn = componentOf(s.node);
    return fn === null || !callsUseI18n(fn);
  });
  check(`each of the ${tSites.length} places that show a moved sentence through t() is in a component that calls useI18n() itself`,
    tSites.length > 0 && unsubscribed.length === 0, unsubscribed.map((s) => `${s.rel}:${s.line} ${s.within}`).join(', '));
  const otherForms = sites.filter((s) => s.form !== 't');
  check('no place shows a moved sentence in another way (from a constant, or a t() whose parameters are not literals)',
    otherForms.length === 0 && tSites.every((s) => s.params !== null), otherForms.map((s) => `${s.rel}:${s.line} ${s.name}`).join(', '));
  const unknownReceivers = sites.filter((s) => s.receiver.show === null);
  check('every place hands its sentence to a receiver these rules know (a Text, a <T>, a WarningBox, a Button, ...)',
    unknownReceivers.length === 0, unknownReceivers.map((s) => `${s.rel}:${s.line}${s.receiver.label}`).join(', '));
}

// ---------------------------------------------------------------------------
// Mutants
// ---------------------------------------------------------------------------

console.log('check-wallet-words: mutants');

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
  const csUrl = files[CS] || i18nUrl ? write(CS, i18nLink) : null;
  const caUrl = files[CA] || i18nUrl ? write(CA, { ...i18nLink, './broadcast-outcome.ts': boUrl, ...(csUrl ? { './cold-signing.ts': csUrl } : {}) }) : null;
  const dlUrl = files[DL] || i18nUrl ? write(DL, i18nLink) : null;
  return {
    i18n: i18nUrl ? await import(i18nUrl) : I,
    bo: await import(boUrl),
    wc: await import(wcUrl),
    pt: ptUrl ? await import(ptUrl) : pending,
    cs: csUrl ? await import(csUrl) : coldSign,
    ca: caUrl ? await import(caUrl) : coldAa,
    dl: dlUrl ? await import(dlUrl) : delegation,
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
    const unsubscribed = displaySites(q).filter((s) => s.form === 't' && !callsUseI18n(componentOf(s.node)));
    check('mutant caught: a component that shows a moved sentence through t() without calling useI18n() (ReplacementConfirm)', unsubscribed.length > 0);
  } catch (e) {
    check('mutant could be built: ReplacementConfirm without useI18n()', false, e instanceof Error ? e.message : String(e));
  }
}

// The off-line signing and the upgrade.
await mutant('one word of a moved sentence changed in English (coldSign.show, a Button title)', ['screen'], async () => {
  const [from, to] = oneWord('en', 'coldSign.show');
  return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
});
await mutant('one word of a moved sentence changed in Spanish (delegation.setCodeWarning, a WarningBox and a longer text)', ['screen'], async () => {
  const [from, to] = oneWord('es', 'delegation.setCodeWarning');
  return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
});
await mutant('one word of a moved sentence changed in English (coldAa.requestCaption, the caption of the request)', ['cold', 'screen'], async () => {
  const [from, to] = oneWord('en', 'coldAa.requestCaption');
  return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
});
await mutant("describeColdAaError's \"Not sent\" title in the active language (t) instead of English, as the screen keeps and shows it", ['cold'], async () =>
  renderEnv(await mutantEnv({ [CA]: [["const notSentTitle = (): string => translateIn('en', 'sessions.notSent');", "const notSentTitle = (): string => t('sessions.notSent');"]] })));
await mutant("coldAaQrPartCaption's single caption in the active language (t) instead of English, which PayloadQr translates", ['cold'], async () =>
  renderEnv(await mutantEnv({ [CA]: [[": translateIn('en', 'coldAa.requestCaption');", ": t('coldAa.requestCaption');"]] })));
try {
  const loaded = await keptLoadedInSpanish({ [CS]: [["export const COLD_SIGN_QR_TOO_LARGE = translateIn('en', 'coldSign.tooLarge');", "export const COLD_SIGN_QR_TOO_LARGE = t('coldSign.tooLarge');"]] });
  check('mutant caught: the kept COLD_SIGN_QR_TOO_LARGE made with t() is Spanish when its module is loaded with the app in Spanish',
    loaded.COLD_SIGN_QR_TOO_LARGE !== before.constants.COLD_SIGN_QR_TOO_LARGE.en);
} catch (e) {
  check('mutant could be built: the kept constant made with t()', false, e instanceof Error ? e.message : String(e));
}
try {
  const anchor = 'export function coldAaVerifiedLine(owner: string): string {';
  const env = await mutantEnv({ [CA]: [[anchor, `export const COLD_AA_SUBMIT_BUTTON = 'Submit to the bundler';\n\n${anchor}`]] });
  const outside = exportedOutsideKept({ ...MODULES, [CA]: env.ca });
  check('mutant caught: a moved constant exported again under a name outside the kept list (COLD_AA_SUBMIT_BUTTON)', outside.includes(`${CA} COLD_AA_SUBMIT_BUTTON`), outside.join(', '));
} catch (e) {
  check('mutant could be built: a moved constant exported again', false, e instanceof Error ? e.message : String(e));
}
{
  const CSV = 'src/screens/ColdSignViews.tsx';
  const text = appSource.text(CSV);
  const keyed = "{t('coldSign.tooLarge')}";
  try {
    if (!text.includes(keyed)) throw new Error(`mutation anchor not found in ${CSV}: ${keyed}`);
    const q = createSourceQuery({ overlay: { [CSV]: text.replace(keyed, '<T>{COLD_SIGN_QR_TOO_LARGE}</T>') } });
    const named = namedInSrc(q);
    check('mutant caught: a screen showing the kept constant by its name instead of the key', named.includes(`${CSV} COLD_SIGN_QR_TOO_LARGE`), named.join(', '));
  } catch (e) {
    check('mutant could be built: a screen naming the kept constant', false, e instanceof Error ? e.message : String(e));
  }
}
{
  const CSS = 'src/screens/ColdSignScreen.tsx';
  const text = appSource.text(CSS);
  const aaWarning = "<WarningBox>{t('coldAa.checkOnSigner')}</WarningBox>";
  await mutant("the smart-account request shows the regular request's warning to check on the signer", ['screen'], async () => {
    if (!text.includes(aaWarning)) throw new Error(`mutation anchor not found in ${CSS}: ${aaWarning}`);
    return renderEnv(REAL, createSourceQuery({ overlay: { [CSS]: text.replace(aaWarning, "<WarningBox>{t('coldSign.checkOnSigner')}</WarningBox>") } }));
  });
  const regularWarning = "<WarningBox>{t('coldSign.checkOnSigner')}</WarningBox>";
  await mutant('a sentence moved from its WarningBox into a plain Text (another receiver)', ['screen'], async () => {
    if (!text.includes(regularWarning)) throw new Error(`mutation anchor not found in ${CSS}: ${regularWarning}`);
    return renderEnv(REAL, createSourceQuery({ overlay: { [CSS]: text.replace(regularWarning, "<Text>{t('coldSign.checkOnSigner')}</Text>") } }));
  });
}
{
  const UAS = 'src/screens/UpgradeAccountScreen.tsx';
  const text = appSource.text(UAS);
  const pick = "{upgrade ? t('upgrade.noSimulation.upgrade') : t('upgrade.noSimulation.revoke')}";
  await mutant("the revocation's confirm shows the upgrade's no-simulation sentence", ['screen'], async () => {
    if (!text.includes(pick)) throw new Error(`mutation anchor not found in ${UAS}: ${pick}`);
    return renderEnv(REAL, createSourceQuery({ overlay: { [UAS]: text.replace(pick, "{upgrade ? t('upgrade.noSimulation.upgrade') : t('upgrade.noSimulation.upgrade')}") } }));
  });
  const subscriptionMutants = [
    [UAS, 'UpgradeAccountScreen', 'export function UpgradeAccountScreen({ navigation }: Props) {\n  useI18n();\n', 'export function UpgradeAccountScreen({ navigation }: Props) {\n'],
    ['src/screens/HomeScreen.tsx', "HomeScreen (whose render helpers cardLink and renderChainCard show Home's hint)", '  // Localisation (phase 22 item 6): Home re-renders when the language changes.\n  useI18n();\n', ''],
  ];
  for (const [rel, what, from, to] of subscriptionMutants) {
    try {
      const src = appSource.text(rel);
      if (!src.includes(from)) throw new Error(`mutation anchor not found in ${rel}: the useI18n() call of ${what}`);
      const q = createSourceQuery({ overlay: { [rel]: src.replace(from, to) } });
      const unsubscribed = displaySites(q).filter((s) => s.form === 't' && s.rel === rel && !callsUseI18n(componentOf(s.node)));
      check(`mutant caught: ${what} without its useI18n() call`, unsubscribed.length > 0);
    } catch (e) {
      check(`mutant could be built: ${what} without useI18n()`, false, e instanceof Error ? e.message : String(e));
    }
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
