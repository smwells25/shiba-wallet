// Settings "Recovery phrase protection" copy, entirely OFFLINE: pins every
// status sentence, the confirm dialog and the outcome alerts produced by
// src/wallet/phrase-protection-copy.ts for each storageProtection() /
// upgradePhraseProtection() state documented in src/wallet/storage.ts,
// and drives the real key vault (createKeyVault over an in-memory
// secure-store fake) through opt-in → protect → biometric change so the
// copy is checked against statuses the vault itself produces. Over every
// part of the Settings screen (screen-parts.mjs), wherever its sections are
// drawn, it also holds by structure that the upgrade starts only from the
// confirm dialog's Protect button, and that screen capture is blocked while
// the recovery phrase is revealed.
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-settings-protection.mjs
//
// The phrase used is the public BIP-39 test mnemonic ("abandon … about").

import { readFileSync } from 'node:fs';
import {
  PHRASE_UNREADABLE_MESSAGE,
  createKeyVault,
} from '../src/wallet/storage.ts';
import {
  protectConfirmMessage,
  describeProtectionStatus,
  describeRevealFailure,
  describeUpgradeOutcome,
  protectionDate,
} from '../src/wallet/phrase-protection-copy.ts';
import { appSource } from './source-query.mjs';
import ts from 'typescript';
import { callSites, callsUnder, declarationsIn, functionIn, guardsOf, mutantCaught, readScreen, removed, screenParts } from './screen-parts.mjs';
import { en as EN_TABLE } from '../src/i18n/en.ts';

// The sentences these names held live only in the string table; they are read from it by key, under the names
// their module exported them by before.
const CANCELLED_TEXT = EN_TABLE['settings.protect.cancelled'];
const NOT_ATTEMPTED_TEXT = EN_TABLE['settings.protect.notAttempted'];
const PROTECT_BUTTON_TITLE = EN_TABLE['settings.protect.titleButton'];
const PROTECT_CONFIRM_MESSAGE = EN_TABLE['settings.protect.message'];
const PROTECT_CONFIRM_TITLE = EN_TABLE['settings.protect.title'];
const STANDARD_COPY_NOTE = EN_TABLE['settings.protect.standardCopy'];

let passed = 0;
let failed = 0;
function check(name, ok) {
  if (ok) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}`);
  }
}

const PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const SINCE = Date.UTC(2026, 9, 2, 12, 0, 0);

function status(over) {
  return {
    phrase: 'standard',
    reason: 'not-attempted',
    detail: null,
    biometricsAvailable: true,
    protectedSince: null,
    standardCopyPresent: true,
    sessionKeys: 'standard',
    policy: 'opt-in',
    canProtectNow: true,
    ...over,
  };
}

// Exact strings from the task brief (do not reword).
const EXPECTED = {
  protected:
    'Your recovery phrase is protected by biometrics (since 2026-10-02). Opening it needs your fingerprint or face every time. If you add or remove a fingerprint or face, or turn off the screen lock, this phone can no longer open it — keep your written recovery phrase safe.',
  standardNote: 'An unprotected copy is still being removed; it goes the next time you approve something.',
  noStrong:
    'This phone has no strong fingerprint or face unlock enrolled, so the phrase is in standard secure storage: code inside the app can read it while the phone is unlocked, and your screen lock is the main protection.',
  notAttempted:
    'Your recovery phrase is in standard secure storage. You can move it into biometric-protected storage below.',
  cancelled: 'Moving your phrase to biometric protection was cancelled.',
  platformRefused:
    'This phone refused biometric-protected storage (KeyStore error 7); the phrase stays in standard secure storage.',
  verifyFailed:
    'The protected copy could not be confirmed, so it was discarded; the phrase stays in standard storage (The protected copy read back different from the original.).',
  reverted: 'The protected copy stopped working after a biometric change; the wallet is using its standard copy.',
  policyOff: 'Biometric protection is turned off for this build.',
  confirm:
    'After this, opening your recovery phrase needs your fingerprint or face. If you ever add or remove a fingerprint or face, or turn off the screen lock, this phone will no longer be able to open the phrase and you will need your written backup. Make sure your written recovery phrase is safe before continuing.',
};

console.log('check-settings-protection: status copy');
{
  const v = describeProtectionStatus(
    status({ phrase: 'protected', reason: null, protectedSince: SINCE, standardCopyPresent: false, canProtectNow: false }),
  );
  check('protected: exact sentence with the date', v.text === EXPECTED.protected);
  check('protected: no removal note when no standard copy is left', v.note === null);
  check('protected: no button, not a warning', !v.showProtectButton && !v.warning);
  const w = describeProtectionStatus(
    status({ phrase: 'protected', reason: null, protectedSince: SINCE, standardCopyPresent: true, canProtectNow: false }),
  );
  check('protected + standard copy present: removal note', w.note === EXPECTED.standardNote && STANDARD_COPY_NOTE === EXPECTED.standardNote);
  check('protected with an unknown date says so', describeProtectionStatus(status({ phrase: 'protected', reason: null, protectedSince: null, canProtectNow: false })).text.includes('(since unknown date)'));
  check('protectionDate is YYYY-MM-DD (UTC)', protectionDate(SINCE) === '2026-10-02' && protectionDate(Number.NaN) === 'unknown date');

  const u = describeProtectionStatus(status({ phrase: 'unreadable', reason: null, detail: PHRASE_UNREADABLE_MESSAGE, canProtectNow: false }));
  check('unreadable: PHRASE_UNREADABLE_MESSAGE verbatim, as a warning, no button', u.text === PHRASE_UNREADABLE_MESSAGE && u.warning && !u.showProtectButton);

  const cases = [
    ['no-strong-biometrics', { canProtectNow: false, biometricsAvailable: false }, EXPECTED.noStrong, false],
    ['not-attempted', {}, EXPECTED.notAttempted, true],
    ['cancelled', { detail: 'User canceled' }, EXPECTED.cancelled, true],
    ['platform-refused', { detail: 'KeyStore error 7' }, EXPECTED.platformRefused, true],
    ['verify-failed', { detail: 'The protected copy read back different from the original.' }, EXPECTED.verifyFailed, true],
    ['reverted', { detail: null }, EXPECTED.reverted, true],
    ['policy-off', { canProtectNow: false, policy: 'off' }, EXPECTED.policyOff, false],
  ];
  for (const [reason, over, text, button] of cases) {
    const v2 = describeProtectionStatus(status({ reason, ...over }));
    check(`standard/${reason}: exact sentence`, v2.text === text);
    check(`standard/${reason}: button ${button ? 'shown' : 'hidden'} (follows canProtectNow)`, v2.showProtectButton === button);
  }
  check('platform-refused without detail drops the parentheses',
    describeProtectionStatus(status({ reason: 'platform-refused', detail: null })).text ===
      'This phone refused biometric-protected storage; the phrase stays in standard secure storage.');
  check('none: nothing shown, no button', describeProtectionStatus(status({ phrase: 'none', reason: null, canProtectNow: false })).text === null);
  check('exported constants match the brief', NOT_ATTEMPTED_TEXT === EXPECTED.notAttempted && CANCELLED_TEXT === EXPECTED.cancelled);
}

console.log('check-settings-protection: confirm dialog and outcome alerts');
{
  check('button title', PROTECT_BUTTON_TITLE === 'Protect with biometrics');
  check('confirm message exact', PROTECT_CONFIRM_MESSAGE === EXPECTED.confirm && PROTECT_CONFIRM_TITLE.length > 0);
  check('outcome protected', describeUpgradeOutcome({ outcome: 'protected', detail: null }).title === 'Recovery phrase protected');
  check('outcome cancelled starts with the status sentence', describeUpgradeOutcome({ outcome: 'cancelled', detail: 'x' }).message.startsWith(EXPECTED.cancelled));
  check('outcome platform-refused carries the detail', describeUpgradeOutcome({ outcome: 'platform-refused', detail: 'KeyStore error 7' }).message === EXPECTED.platformRefused);
  check('outcome verify-failed carries the detail',
    describeUpgradeOutcome({ outcome: 'verify-failed', detail: 'The protected copy read back different from the original.' }).message === EXPECTED.verifyFailed);
  const f = describeUpgradeOutcome({ outcome: 'failed', detail: 'disk full' });
  check('outcome failed names the detail and claims nothing about where the phrase is', f.message.includes('(disk full)') && !/stays in standard/.test(f.message));
  for (const o of ['already-protected', 'no-wallet', 'no-strong-biometrics', 'policy-off', 'skipped']) {
    const a = describeUpgradeOutcome({ outcome: o, detail: null });
    check(`outcome ${o} has a title and message`, a.title.length > 0 && a.message.length > 0);
  }
}

console.log('check-settings-protection: reveal failure');
{
  const r = describeRevealFailure(status({ phrase: 'unreadable', reason: null, canProtectNow: false }));
  check('unreadable → PHRASE_UNREADABLE_MESSAGE', r.message === PHRASE_UNREADABLE_MESSAGE);
  for (const p of ['unreadable', 'none', 'protected', 'standard']) {
    const m = describeRevealFailure(status({ phrase: p })).message;
    check(`${p}: no "No recovery phrase found" wording`, !/No recovery phrase found/i.test(m));
  }
}

console.log('check-settings-protection: against the real vault');
{
  // In-memory expo-secure-store fake: protected items are bound to a
  // "biometric set" that a test can change (the platform then deletes or
  // refuses to open them).
  const items = new Map();
  let bioSet = 1;
  let cancelNext = false;
  const backend = {
    async getItemAsync(key, opts) {
      const it = items.get(key);
      if (!it) return null;
      if (opts?.requireAuthentication) {
        if (cancelNext) {
          cancelNext = false;
          throw new Error('User canceled the authentication');
        }
        if (it.bio !== bioSet) return null;
      }
      return it.value;
    },
    async setItemAsync(key, value, opts) {
      if (opts?.requireAuthentication && cancelNext) {
        cancelNext = false;
        throw new Error('User canceled the authentication');
      }
      items.set(key, { value, bio: opts?.requireAuthentication ? bioSet : null });
    },
    async deleteItemAsync(key) {
      items.delete(key);
    },
    canUseBiometricAuthentication() {
      return true;
    },
    whenUnlockedThisDeviceOnly: 0,
  };
  const vault = createKeyVault(backend, { now: () => SINCE });
  await vault.saveNewPhrase(PHRASE);
  let st = await vault.status();
  check('opt-in fresh wallet → not-attempted copy with the button',
    describeProtectionStatus(st).text === EXPECTED.notAttempted && describeProtectionStatus(st).showProtectButton);

  cancelNext = true;
  let r = await vault.upgrade({});
  st = await vault.status();
  check('cancelled upgrade → cancelled alert and cancelled status with the button',
    r.outcome === 'cancelled' && describeProtectionStatus(st).text === EXPECTED.cancelled && describeProtectionStatus(st).showProtectButton);

  r = await vault.upgrade({});
  st = await vault.status();
  check('protect → "Recovery phrase protected" alert', describeUpgradeOutcome(r).title === 'Recovery phrase protected');
  check('protected status sentence from the vault', describeProtectionStatus(st).text === EXPECTED.protected && !describeProtectionStatus(st).showProtectButton);

  bioSet = 2; // a fingerprint was added
  let read = null;
  try {
    read = await vault.readPhrase('Reveal recovery phrase');
  } catch {
    read = null; // WalletContext.revealMnemonic swallows errors into null
  }
  st = await vault.status();
  check('after a biometric change the reveal yields nothing', read === null);
  check('…and the fresh status explains it with PHRASE_UNREADABLE_MESSAGE',
    st.phrase === 'unreadable' && describeRevealFailure(st).message === PHRASE_UNREADABLE_MESSAGE &&
      describeProtectionStatus(st).text === PHRASE_UNREADABLE_MESSAGE);
}

console.log('check-settings-protection: source rules');
{
  const src = readScreen(appSource, 'Settings', 'ScrollView');
  check('Settings no longer says "No recovery phrase found"', !/No recovery phrase found/.test(src));
  check('Settings calls upgradePhraseProtection only from the confirm dialog',
    // Phase 23 item 8: the dialog's title and message are shown through the string table (the title asked for by
    // its key, the message through localize).
    (src.match(/upgradePhraseProtection\(/g) ?? []).length === 1 && /Alert\.alert\(t\('settings\.protect\.title'\), localize\(protectConfirmMessage\(protection\)\)/.test(src));
  // The same rule asked by structure over every part of the Settings screen (screen-parts.mjs), so it holds
  // wherever the section is written: the one call of upgradePhraseProtection is inside the onPress of the "Protect"
  // button of Alert.alert(t('settings.protect.title'), …).
  {
    const upgradeProblems = (t) => {
      const problems = [];
      const calls = callSites(t, screenParts(t, 'Settings'), 'upgradePhraseProtection');
      if (calls.length !== 1) problems.push(`upgradePhraseProtection is called ${calls.length} times in Settings (once expected)`);
      for (const c of calls) {
        let fn = c.node.parent;
        while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
        const prop = fn && fn.parent;
        const button = prop && prop.parent;
        const list = button && button.parent;
        const dialog = list && list.parent;
        const ok = prop && ts.isPropertyAssignment(prop) && prop.name.getText() === 'onPress' &&
          ts.isObjectLiteralExpression(button) &&
          button.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'text' && t.normalized(p.initializer) === "tx('Protect')") &&
          ts.isArrayLiteralExpression(list) && ts.isCallExpression(dialog) && t.normalized(dialog.expression) === 'Alert.alert' &&
          dialog.arguments[2] === list && t.normalized(dialog.arguments[0]) === "t('settings.protect.title')";
        if (!ok) problems.push(`${c.rel}:${c.line} upgradePhraseProtection is not called from the "Protect" button of the confirm dialog`);
      }
      return problems;
    };
    const problems = upgradeProblems(appSource);
    check('Settings starts the phrase protection upgrade only from the "Protect" button of its confirm dialog (by structure, every part of the screen)',
      problems.length === 0, problems.join('; '));
    const upgradeCall = (t) => callSites(t, screenParts(t, 'Settings'), 'upgradePhraseProtection').map((c) => c.node);
    for (const [name, edits] of [
      ['the upgrade started without the dialog', [{ node: (t) => functionIn(t, screenParts(t, 'Settings'), 'onProtect').node.body.statements[0], to: (old) => `void upgradePhraseProtection();\n    ${old}`, what: 'the first statement of onProtect' }]],
      ['the upgrade started from the dialog\'s Cancel button', [{
        node: (t) => upgradeCall(t).map((n) => {
          let p = n.parent;
          while (p && !ts.isObjectLiteralExpression(p)) p = p.parent;
          return p ? p.properties.find((x) => x.name && x.name.getText() === 'text').initializer : null;
        }),
        to: "tx('Cancel')", what: 'the text of the button that starts the upgrade',
      }]],
      ['the upgrade started from another dialog', [{
        node: (t) => upgradeCall(t).map((n) => {
          let p = n.parent;
          while (p && !(ts.isCallExpression(p) && p.expression.getText() === 'Alert.alert')) p = p.parent;
          return p ? p.arguments[0] : null;
        }),
        to: "tx('Something else')", what: 'the title of the dialog that starts the upgrade',
      }]],
      ['the call removed (nothing to protect with)', [{ node: (t) => upgradeCall(t).map((n) => n.parent.parent.parent), to: removed, what: 'the statement that awaits the upgrade' }]],
    ]) {
      check(`…mutant caught: ${name}`, ...mutantCaught(appSource, edits, (t) => upgradeProblems(t).length > 0));
    }
  }
  // Feature 12: the dialog text is PROTECT_CONFIRM_MESSAGE itself unless
  // imported keys would move too (check-key-import.mjs pins the extension).
  check('the confirm message is PROTECT_CONFIRM_MESSAGE when no imported key is in standard storage',
    protectConfirmMessage(null) === PROTECT_CONFIRM_MESSAGE &&
      protectConfirmMessage({ importedKeys: { total: 1, standard: 0, protected: 1, unreadable: 0, damaged: false } }) === PROTECT_CONFIRM_MESSAGE);
  check('Settings re-reads the status on focus', /useFocusEffect\(reloadProtection\)/.test(src));
}

// The screen-capture block while the recovery phrase is shown, asked by structure over every part of Settings
// (screen-parts.mjs), so that it holds wherever the reveal is drawn: in the one scroll today, or in a sub-screen of
// its own. Each component that holds a revealed phrase ([revealed, setRevealed] = useState) runs one effect, re-run
// when `revealed` changes, that blocks screen capture with the key 'seed-reveal' only while a phrase is revealed and
// returns the cleanup that allows it again with the same key; the capture calls come from expo-screen-capture; and
// every element that hands the revealed phrase to a section is drawn by such a component.
console.log('check-settings-protection: the screen-capture block of the revealed phrase (by structure)');
{
  const CAPTURE_KEY = "'seed-reveal'";
  const captureProblems = (t) => {
    const problems = [];
    const parts = screenParts(t, 'Settings');
    const decls = declarationsIn(t, parts, '[revealed, setRevealed]');
    if (decls.length === 0) return ['the revealed phrase\'s state ([revealed, setRevealed] = useState) is declared nowhere in Settings'];
    // Each component that holds a revealed phrase (one today; an index may give the reveal and the wipe a
    // screen each) runs the block itself.
    const holders = [];
    for (const d of decls) {
      if (!/^useState\b/.test(d.init ?? '')) problems.push(`${d.rel}: [revealed, setRevealed] is not a useState (${d.init})`);
      let holder = d.node.parent;
      while (holder && !ts.isFunctionLike(holder)) holder = holder.parent;
      if (!holder) {
        problems.push(`${d.rel}: the revealed phrase's state is declared outside a component`);
        continue;
      }
      holders.push({ rel: d.rel, holder });
      const rel = d.rel;
      const blocks = callsUnder(t, holder, 'useEffect').filter((c) => c.node.arguments[0] && callsUnder(t, c.node.arguments[0], 'preventScreenCaptureAsync').length > 0);
      if (blocks.length !== 1) problems.push(`${rel}: the component that holds the revealed phrase runs ${blocks.length} effects that block screen capture (one expected)`);
      for (const b of blocks) {
        const [effect, deps] = b.node.arguments;
        if (!deps || !ts.isArrayLiteralExpression(deps) || !deps.elements.some((x) => t.normalized(x) === 'revealed')) problems.push(`${rel}: the capture block is not re-run when the revealed phrase changes (its dependencies are ${deps ? t.normalized(deps) : 'missing'})`);
        const prevents = callsUnder(t, effect, 'preventScreenCaptureAsync');
        const allows = callsUnder(t, effect, 'allowScreenCaptureAsync');
        if (prevents.length !== 1 || prevents[0].args[0] !== CAPTURE_KEY || prevents[0].args.length !== 1) problems.push(`${rel}: the block calls preventScreenCaptureAsync as ${JSON.stringify(prevents.map((c) => c.text))} (one call with ${CAPTURE_KEY} expected)`);
        else if (!guardsOf(t, prevents[0].node).some((g) => g.condition === 'revealed' && g.branch === 'then')) problems.push(`${rel}: the block does not run only while a phrase is revealed (not under if (revealed))`);
        const cleanup = allows.filter((c) => {
          let fn = c.node.parent;
          while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
          return fn && ts.isReturnStatement(fn.parent) && fn.parent.expression === fn && (() => {
            let up = fn.parent.parent;
            while (up && !ts.isFunctionLike(up)) up = up.parent;
            return up === effect;
          })();
        });
        if (allows.length !== 1 || cleanup.length !== 1 || cleanup[0].args[0] !== CAPTURE_KEY) problems.push(`${rel}: the block's cleanup does not allow capture again with ${CAPTURE_KEY} (allowScreenCaptureAsync calls: ${JSON.stringify(allows.map((c) => c.text))}, in the returned cleanup: ${cleanup.length})`);
      }
      for (const name of ['preventScreenCaptureAsync', 'allowScreenCaptureAsync']) {
        const from = t.imports(rel).find((i) => i.local === name && !i.typeOnly);
        if (!from || from.module !== 'expo-screen-capture' || from.imported !== name) problems.push(`${name} does not come from expo-screen-capture in ${rel}`);
      }
    }
    // Every element that hands the revealed phrase on is drawn by a component that holds it and runs the block.
    let handers = 0;
    for (const r of parts) {
      const visit = (n) => {
        if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText() === 'revealed')) {
          handers += 1;
          const inside = holders.some((h) => r === h.rel && n.getStart() >= h.holder.getStart() && n.end <= h.holder.end);
          if (!inside) problems.push(`${r}:${t.lineOf(n)} hands the revealed phrase to ${n.tagName.getText()} outside a component that blocks screen capture`);
        }
        ts.forEachChild(n, visit);
      };
      visit(t.parse(r));
    }
    if (handers === 0) problems.push('no element hands the revealed phrase to a section');
    return problems;
  };
  const problems = captureProblems(appSource);
  check('while the recovery phrase is revealed, screen capture is blocked with the key \'seed-reveal\' by each component that holds it, and allowed again by the effect\'s cleanup; the phrase is handed on only where such a component draws it (by structure, every part of the screen)',
    problems.length === 0, problems.join('; '));
  const effectOf = (t) => {
    const d = declarationsIn(t, screenParts(t, 'Settings'), '[revealed, setRevealed]')[0];
    let holder = d.node.parent;
    while (holder && !ts.isFunctionLike(holder)) holder = holder.parent;
    return callsUnder(t, holder, 'useEffect').find((c) => callsUnder(t, c.node.arguments[0], 'preventScreenCaptureAsync').length > 0)?.node ?? null;
  };
  const ifIn = (t) => {
    let found = null;
    const visit = (n) => {
      if (!found && ts.isIfStatement(n)) found = n;
      ts.forEachChild(n, visit);
    };
    const e = effectOf(t);
    if (e) visit(e.arguments[0]);
    return found;
  };
  for (const [name, edits] of [
    ['the capture block removed from the reveal', [{ node: (t) => effectOf(t)?.parent ?? null, to: removed, what: 'the statement of the capture block' }]],
    ['the block run whether or not a phrase is revealed', [{ node: (t) => ifIn(t)?.expression ?? null, to: 'true', what: 'the condition of the capture block' }]],
    ['the block under the opposite condition', [{ node: (t) => ifIn(t)?.expression ?? null, to: '!revealed', what: 'the condition of the capture block' }]],
    ['the block with another key', [{ node: (t) => (effectOf(t) ? callsUnder(t, effectOf(t).arguments[0], 'preventScreenCaptureAsync')[0].node.arguments[0] : null), to: "'default'", what: 'the key of the capture block' }]],
    ['the block without its cleanup (capture never allowed again)', [{
      node: (t) => {
        const i = ifIn(t);
        return i && ts.isBlock(i.thenStatement) ? i.thenStatement.statements.find((x) => ts.isReturnStatement(x)) ?? null : null;
      },
      to: removed, what: 'the return of the cleanup',
    }]],
    ['the cleanup with another key', [{ node: (t) => (effectOf(t) ? callsUnder(t, effectOf(t).arguments[0], 'allowScreenCaptureAsync')[0].node.arguments[0] : null), to: "'default'", what: 'the key of the cleanup' }]],
    ['the block not re-run when the phrase is revealed (no dependencies)', [{ node: (t) => effectOf(t)?.arguments[1] ?? null, to: '[]', what: 'the dependencies of the capture block' }]],
    ['the phrase handed to a section by a component without the block', [{
      node: (t) => t.parse(declarationsIn(t, screenParts(t, 'Settings'), '[revealed, setRevealed]')[0].rel).statements.at(-1),
      to: (old) => `${old}\n\nexport function ElsewhereScreen({ revealed }: { revealed: string | null }) {\n  return <BackupSection revealed={revealed} />;\n}`,
      what: 'the last statement of the file that holds the revealed phrase',
    }]],
    ['a second component that holds a revealed phrase of its own, without the block', [{
      node: (t) => t.parse(declarationsIn(t, screenParts(t, 'Settings'), '[revealed, setRevealed]')[0].rel).statements.at(-1),
      to: (old) => `${old}\n\nexport function ElsewhereScreen() {\n  const [revealed, setRevealed] = useState<string | null>(null);\n  return <BackupSection revealed={revealed} setRevealed={setRevealed} />;\n}`,
      what: 'the last statement of the file that holds the revealed phrase',
    }]],
  ]) {
    check(`…mutant caught: ${name}`, ...mutantCaught(appSource, edits, (t) => captureProblems(t).length > 0));
  }
}

console.log(`\ncheck-settings-protection: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
