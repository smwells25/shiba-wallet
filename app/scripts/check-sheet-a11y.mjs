// Slice p33-25b, entirely OFFLINE: the WalletConnect approval sheet for a
// screen reader, after TalkBack pass p33-25a (docs/phases/phase-33.md). The
// pass found that a request sheet opened without a word while the focus
// stayed on the screen behind it (finding 1), that the focus was thrown back
// there while the sheet was read (finding 2), that the held-back approving
// button said nothing about why or when it became available (finding 3), that
// no warning box was spoken as a warning (finding 4), that every row was two
// stops and "Exactly what is signed" was not a heading (finding 5), and that
// the test-network banner of the screen behind sat between Sign and Reject
// (finding 6).
//
// What this suite proves: the pure helpers in src/a11y.ts (what is spoken,
// and when the focus and the announcements are sent, with fake timers), and,
// by reading the sources, that the sheet and its provider use them as the
// slice says. Every source check is run against a mutated copy of the source
// as well, and must fail there.
//
// At the end, through scripts/source-query.mjs (the syntax tree, not the
// text): every <Switch> under app/src has a spoken name, its own or, when it
// is hidden from a screen reader, that of the row around it (the shared
// consent row is one switch element named by its sentence), and the app's
// colours, and so does every use of a component that passes its own
// accessibilityLabel on to its switch; the two consent switches of the sheet
// are named with the sentence drawn beside them, in English and in Spanish. Every `spoken`
// attribute under app/src (a row's one spoken stop) has no text written
// outside the string table, so it is spoken in the chosen language; the nine
// account rows of the Bridge, Staking and Lend confirms say in English word
// for word what they said before, and their visible label, value and
// address line are unchanged.
//
// What it cannot prove: what TalkBack or VoiceOver really do with these
// props and events (whether the hidden screen behind is really skipped,
// whether the focus event lands on the first line, whether an announcement
// interrupts the item being read, how a disabled button is worded). Those
// need a pass on the emulator with TalkBack, and on iOS with VoiceOver.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-sheet-a11y.mjs

import { readFileSync } from 'node:fs';
import ts from 'typescript';
import {
  ANNOUNCE_FOCUS_SETTLE_MS,
  approveButtonSpokenLabel,
  behindSheetA11yProps,
  createAvailabilityAnnouncer,
  createOpeningFocus,
  sheetOpeningSpokenLabel,
  spokenRowLabel,
  spokenShortAddress,
  spokenWarningText,
  withShortAddresses,
} from '../src/a11y.ts';
import { localize, setActiveLanguage, t } from '../src/i18n/index.ts';
import { en } from '../src/i18n/en.ts';
import { check, failed, passed } from './harness.mjs';
import { appSource, createSourceQuery } from './source-query.mjs';
import { WC_SHEET_FILES, wcSheetText } from './wc-sheet-source.mjs';

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
// The sheet's files (the sheet, its frame, its rows and one file per kind of request), read as one text.
const sheet = wcSheetText();
const provider = read('wallet/WalletConnectContext.tsx');
// The drawing of the provider: the screen behind, the notice, the sent view or the sheet.
const host = read('components/WcSheetHost.tsx');
const noticeSrc = read('components/ConnectedAppsNotice.tsx');
// The Button and WarningBox live in src/ui (components.tsx exports them again).
const components = read('components.tsx');
const button = read('ui/Button.tsx');
const warningBox = read('ui/WarningBox.tsx');
const a11ySrc = read('a11y.ts');

/** The source of one top-level function of a file, up to the next one. */
const fnOf = (src, name) => {
  const m = new RegExp(`\\n(?:export )?function ${name}\\(`).exec(src);
  if (!m) return '';
  const next = /\n(?:export )?function /g;
  next.lastIndex = m.index + 1;
  const end = next.exec(src);
  return src.slice(m.index, end ? end.index : undefined);
};
/**
 * A copy of `src` with `from` replaced by `to`, or null when `from` does not
 * occur. Every source predicate below is wrapped by `predicate`, which treats
 * a null source as passing, so a mutant check whose target is missing (the
 * source changed, or the suite runs against older sources) FAILS: a mutation
 * that was not made proves nothing.
 */
const mutate = (src, from, to) => (src.includes(from) ? src.replace(from, to) : null);
const predicate = (fn) => (...srcs) => (srcs.flat().some((x) => x === null) ? true : fn(...srcs));

const ADDRESS = '0x16DA2CAeaDa26516F919C6872F6C38AB378CaC5C';
const TOKEN = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const DIGEST = '0x59e4555b7a1f0c0e2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7041ae';
const MESSAGE = JSON.stringify({ from: ADDRESS, to: TOKEN, value: '250000', validAfter: '0', validBefore: '1767225600', nonce: DIGEST }, null, 2);

// ---------------------------------------------------------------------------
// The pure helpers (src/a11y.ts)
// ---------------------------------------------------------------------------
setActiveLanguage('en');

// Findings 1, 2 and 6: the screen behind a sheet.
{
  const shown = behindSheetA11yProps(true);
  const gone = behindSheetA11yProps(false);
  check('finding 1/2/6: while a sheet is shown, the screen behind is hidden from screen readers on Android (no-hide-descendants) and on iOS (accessibilityElementsHidden)',
    shown.importantForAccessibility === 'no-hide-descendants' && shown.accessibilityElementsHidden === true);
  check('…and without a sheet both are set back explicitly (auto, false), the same two keys either way',
    gone.importantForAccessibility === 'auto' && gone.accessibilityElementsHidden === false &&
      Object.keys(shown).sort().join() === Object.keys(gone).sort().join());
}

// Finding 4: a warning is spoken as a warning, whole.
{
  const sentence = 'This approval stays valid long after the purchase.';
  check('finding 4: a warning is spoken "Warning: " and its sentence, whole', spokenWarningText(sentence) === `Warning: ${sentence}`);
  check('…a Hide-amounts mask inside it is spoken in words', spokenWarningText('Pays •••• USDC to the shop.') === 'Warning: Pays (amount hidden) USDC to the shop.');
  check('…a warning that names an address keeps every character of it', spokenWarningText(`Pays ${ADDRESS}.`).includes(ADDRESS));
  setActiveLanguage('es');
  check('…in Spanish the prefix is the table\'s ("Advertencia: ")', spokenWarningText('Texto.') === 'Advertencia: Texto.' && spokenWarningText('•••• USDC').includes('(importe oculto)'));
  setActiveLanguage('en');
}

// Finding 5: one stop per row, the value never shortened.
{
  const cases = [
    ['Payee', ADDRESS],
    ['Token contract', TOKEN],
    ['Digest', DIGEST],
    ['Amount', '0.25 USDC'],
    ['Message', MESSAGE],
  ];
  check('finding 5: a row is spoken as its label and then its value, exactly as drawn (address, token contract, digest, amount, a whole message)',
    cases.every(([label, value]) => spokenRowLabel(label, value) === `${label}: ${value}`));
  check('…the 42-character payee and the 66-character digest are spoken whole, character for character',
    spokenRowLabel('Payee', ADDRESS).endsWith(ADDRESS) && spokenRowLabel('Digest', DIGEST).endsWith(DIGEST) && spokenRowLabel('Message', MESSAGE).length === 'Message: '.length + MESSAGE.length);
  check('…the shortening helper used elsewhere would have changed it (so the check above can see a shortened value)',
    withShortAddresses(ADDRESS) !== ADDRESS && !`Payee: ${withShortAddresses(ADDRESS)}`.includes(ADDRESS));
  check('…a masked amount is spoken in words, nothing else changes', spokenRowLabel('Amount', '•••• USDC') === 'Amount: (amount hidden) USDC');
}

// Finding 3: the held-back button says why; its state comes from accessibilityState.
{
  const end = t('wc.reach.end');
  const both = t('wc.reach.both');
  const wait = t('wc.wait.earlier');
  check('finding 3: a held-back button with the footer\'s reason is spoken "<title>. <reason>"',
    approveButtonSpokenLabel('Sign', true, [null, end]) === `Sign. ${end}`);
  check('…both footer lines, in the footer\'s order (the earlier answer first, then the reach line)',
    approveButtonSpokenLabel('Approve & send batch', true, [wait, both]) === `Approve & send batch. ${wait} ${both}`);
  check('…an available button is labelled with its plain title, explicitly (slice p33-25d: Android keeps the old description when a label is taken away), whatever lines the footer still holds',
    approveButtonSpokenLabel('Sign', false, [null, end]) === 'Sign' && approveButtonSpokenLabel('Approve & send batch', false, [wait, both]) === 'Approve & send batch' && approveButtonSpokenLabel('Sign', false, [null, null]) === 'Sign');
  check('…a held-back button without a footer line is labelled with its plain title too (its disabled state is still spoken)',
    approveButtonSpokenLabel('Sign', true, [null, null]) === 'Sign' && approveButtonSpokenLabel('Sign', true, ['', null]) === 'Sign');
  check('…the label is a string in every case, never left out (a release replaces the reason of the hold that ended)',
    [true, false].every((held) => [[null, null], [null, end], [wait, null], [wait, both], ['', '']].every((lines) => typeof approveButtonSpokenLabel('Sign', held, lines) === 'string')));
}

// Finding 3: "available now" once per release after a hold with a reason.
{
  const said = [];
  const a = createAvailabilityAnnouncer({ announce: (m) => said.push(m) });
  const msg = t('wc.approve.available', { button: 'Sign' });
  a.update({ disabled: true, reasonShown: false, message: msg }); // measuring
  a.update({ disabled: false, reasonShown: false, message: msg }); // fits on the screen
  check('finding 3: a request that is available at the first measurement opens without the sentence', said.length === 0);
  a.update({ disabled: true, reasonShown: true, message: msg }); // a warning appeared (p32-1k)
  a.update({ disabled: true, reasonShown: true, message: msg });
  a.update({ disabled: false, reasonShown: false, message: msg }); // the end reached again
  check('…after a hold with a reason, becoming available is said once', said.length === 1 && said[0] === 'Sign is available now.', JSON.stringify(said));
  a.update({ disabled: false, reasonShown: false, message: msg });
  a.update({ disabled: false, reasonShown: false, message: msg });
  check('…and not again while it stays available', said.length === 1);
  a.update({ disabled: true, reasonShown: true, message: msg });
  a.update({ disabled: true, reasonShown: false, message: msg }); // e.g. the identity switch still off
  a.update({ disabled: false, reasonShown: false, message: msg });
  check('…a second hold with a reason, released later, is said again', said.length === 2);
  a.update({ disabled: true, reasonShown: true, message: msg });
  a.dispose();
  a.update({ disabled: false, reasonShown: false, message: msg });
  check('…nothing is said after the button unmounted', said.length === 2);
  setActiveLanguage('es');
  check('…in Spanish the sentence is the table\'s draft', t('wc.approve.available', { button: 'Firmar' }) === 'Firmar ya está disponible.');
  setActiveLanguage('en');
}

// Finding 1: the opening line and when the focus is sent.
{
  check('finding 1: the first line says what opened and then itself, whole',
    sheetOpeningSpokenLabel('Sign typed data', spokenWarningText('This request did not come through WalletConnect Verify.')) ===
      'New request: Sign typed data. Warning: This request did not come through WalletConnect Verify.');
  setActiveLanguage('es');
  check('…in Spanish', sheetOpeningSpokenLabel('Firmar datos tipados', 'Línea.') === 'Nueva solicitud: Firmar datos tipados. Línea.');
  setActiveLanguage('en');
  const timers = [];
  let sent = 0;
  const fake = {
    send: () => { sent += 1; },
    schedule: (run, ms) => { const h = { run, ms, live: true }; timers.push(h); return h; },
    cancel: (h) => { h.live = false; },
  };
  const f = createOpeningFocus(fake);
  check('…nothing is sent before the line has been laid out', sent === 0 && timers.length === 0);
  f.laidOut();
  check('…after its layout the focus is scheduled once, after the settle delay', timers.length === 1 && timers[0].ms === ANNOUNCE_FOCUS_SETTLE_MS && sent === 0);
  f.laidOut();
  f.laidOut();
  check('…a later layout (the sheet re-rendered) schedules nothing more', timers.length === 1);
  timers[0].run();
  check('…and the focus is sent once', sent === 1);
  const g = createOpeningFocus(fake);
  g.laidOut();
  g.dispose();
  const h = timers[timers.length - 1];
  if (h.live) h.run();
  check('…a sheet that closes before the delay sends nothing and cancels its timer', sent === 1 && h.live === false);
  // A timer that fires although it was cancelled (the cancel came too late) still sends nothing once the sheet has closed.
  let lateSent = 0;
  let lateRun = null;
  const late = createOpeningFocus({ send: () => { lateSent += 1; }, schedule: (run) => { lateRun = run; return 1; }, cancel: () => {} });
  late.laidOut();
  late.dispose();
  if (lateRun) lateRun();
  check('…and a timer that fires although the sheet has closed sends nothing', lateRun !== null && lateSent === 0);
}

// None of the helpers can change whether a button works.
check('rule of p32-1k untouched: no helper of this slice reads or returns a decision about approving (they only build text or call what they are given)',
  !/approveLocked|reachStatus|endReachedNow|isScreenReaderEnabled/.test(a11ySrc));

// ---------------------------------------------------------------------------
// The sources (the sheet is React Native and cannot run here)
// ---------------------------------------------------------------------------

// Findings 1, 2 and 6: the screen behind is hidden while a sheet renders. The
// provider (src/wallet/WalletConnectContext.tsx) decides whether a sheet shows
// and which one; its host (src/components/WcSheetHost.tsx) draws the screen
// behind in one always-rendered view with the props of behindSheetA11yProps,
// and the sent view or the sheet after it. The rule is read across both.
const behindOk = predicate((providerSrc, hostSrc) => {
  const body = providerSrc.slice(providerSrc.indexOf('<WalletConnectContext.Provider value={value}>'));
  const hostBody = hostSrc.slice(hostSrc.indexOf('export function WcSheetHost('));
  return providerSrc.includes('  const sheetShown = Boolean(sentShown) || Boolean(head);\n') &&
    // The provider draws the screens only inside its host, and hands it sheetShown.
    /^<WalletConnectContext\.Provider value=\{value\}>\s*<WcSheetHost\s[^>]*\bsheetShown=\{sheetShown\}[^>]*>\s*\{children\}\s*<\/WcSheetHost>\s*<\/WalletConnectContext\.Provider>/.test(body) &&
    (body.match(/\{children\}/g) ?? []).length === 1 &&
    // The sent view first, then the approval sheet for the head of the queue, else nothing.
    /const overlay: WcSheetHostOverlay \| null = sentShown\s*\?\s*\{ kind: 'sent', result: sentShown, onDone: onSentDone \}\s*:\s*head\s*\?\s*\{\s*kind: 'request',[\s\S]*?\n {6}: null;\n/.test(providerSrc) &&
    hostSrc.includes("import { behindSheetA11yProps } from '../a11y';") &&
    hostBody.includes('*/}\n      <View style={styles.fill} collapsable={false} {...behindSheetA11yProps(sheetShown)}>\n        {children}\n      </View>\n') &&
    !hostBody.includes('sheetShown ?') &&
    !hostBody.includes('sheetShown &&') &&
    (hostBody.match(/\{children\}/g) ?? []).length === 1 &&
    /\{overlay === null \? null : overlay\.kind === 'sent' \? \(\s*<WcSentView[\s\S]*\) : \(\s*<WcApprovalSheet/.test(hostBody);
});
check('findings 1, 2, 6: the screen behind (the navigator and the test-network banner) sits in one always-rendered view, hidden from screen readers exactly while the sent view or the approval sheet renders',
  behindOk(provider, host));
check('…(mutant) the props not spread is caught', !behindOk(provider, mutate(host, ' {...behindSheetA11yProps(sheetShown)}', '')));
check('…(mutant) the screen behind never hidden is caught', !behindOk(mutate(provider, 'const sheetShown = Boolean(sentShown) || Boolean(head);', 'const sheetShown = false;'), host));
check('…(mutant) hiding only for the approval sheet, not the sent view, is caught', !behindOk(mutate(provider, 'Boolean(sentShown) || Boolean(head)', 'Boolean(head)'), host));
check('…(mutant) a wrapper rendered only while a sheet shows (it would remount the screen behind) is caught',
  !behindOk(provider, mutate(host, '      <View style={styles.fill} collapsable={false} {...behindSheetA11yProps(sheetShown)}>\n        {children}\n      </View>',
    '      {sheetShown ? <View style={styles.fill} collapsable={false} {...behindSheetA11yProps(sheetShown)}>\n        {children}\n      </View> : children}')));
check('…(mutant) the provider handing its host a constant instead of sheetShown is caught',
  !behindOk(mutate(provider, '        sheetShown={sheetShown}\n', '        sheetShown={false}\n'), host));
check('…(mutant) the provider drawing the screens outside its host is caught',
  !behindOk(mutate(provider, '      >\n        {children}\n      </WcSheetHost>', '      />\n      {children}'), host));
check('…(mutant) the approval sheet put before the sent view is caught',
  !behindOk(mutate(provider, 'const overlay: WcSheetHostOverlay | null = sentShown\n    ? { kind: \'sent\', result: sentShown, onDone: onSentDone }\n    : head',
    'const overlay: WcSheetHostOverlay | null = !head && sentShown\n    ? { kind: \'sent\', result: sentShown, onDone: onSentDone }\n    : head'), host));

// iOS: both sheets are modal views.
const modalOk = predicate((src) => (src.match(/<View style=\{styles\.backdrop\} accessibilityViewIsModal>/g) ?? []).length === 2 && !src.includes('<View style={styles.backdrop}>'));
check('findings 1, 2 (iOS): the approval sheet and the sent view are modal views for VoiceOver (accessibilityViewIsModal on the backdrop)', modalOk(sheet));
check('…(mutant) one backdrop without it is caught', !modalOk(mutate(sheet, '<View style={styles.backdrop} accessibilityViewIsModal>', '<View style={styles.backdrop}>')));

// Finding 1: the title in the frame, the first line takes the focus and says it.
const frameOk = predicate((src) => {
  const frame = fnOf(src, 'ApprovalFrame');
  const top = frame.indexOf('{frame.top}');
  const title = frame.indexOf('<Text accessibilityRole="header" style={[styles.modalTitle, { color: theme.text }]}>{title}</Text>');
  const content = frame.indexOf('{content}');
  return frame.includes('<SheetContexts title={title}>') && frame.includes('</SheetContexts>') && top > 0 && title > top && content > title &&
    (src.match(/<ApprovalFrame frame=\{frame\} title=\{/g) ?? []).length === 6 &&
    (src.match(/style=\{\[styles\.modalTitle, \{ color: theme\.text \}\]\}/g) ?? []).length === 1;
});
check('finding 1: every request\'s title is drawn by the frame (a heading, after the origin line, before the content), the one title the sheet has', frameOk(sheet));
check('…(mutant) a body that still draws its own title is caught',
  !frameOk(mutate(sheet, "    <ApprovalFrame frame={frame} title={tx('Connection request')}>\n", "    <ApprovalFrame frame={frame} title={tx('Connection request')}>\n      <Text accessibilityRole=\"header\" style={[styles.modalTitle, { color: theme.text }]}>x</Text>\n")));
const openingOk = predicate((src) => {
  const banner = fnOf(src, 'IdentityBanner');
  const wrapperAt = banner.indexOf('ref={lineRef}');
  const wrapperEnd = banner.indexOf('</View>', wrapperAt);
  const lines = ['<Text style={[styles.simulationOk, { color: theme.success }]}>{identity.message}</Text>',
    '<Text style={[styles.simulationOk, { color: theme.text }]}>{identity.message}</Text>', '<WarningBox>{identity.message}</WarningBox>'];
  return banner.includes('const title = useContext(SheetTitleContext);') &&
    banner.includes("if (lineRef.current) AccessibilityInfo.sendAccessibilityEvent(lineRef.current, 'focus');") &&
    banner.includes('const controller = createOpeningFocus({') && banner.includes('controller.dispose();') && /\}, \[\]\);/.test(banner) &&
    banner.includes("const warningLine = identity.status !== 'verified' && identity.status !== 'browser';") &&
    banner.includes('const lineSpoken = warningLine ? spokenWarningText(localize(identity.message)) : identity.message;') &&
    /<View\s+ref=\{lineRef\}\s+accessible\s+accessibilityLabel=\{title !== null \? sheetOpeningSpokenLabel\(title, lineSpoken\) : lineSpoken\}\s+collapsable=\{false\}\s+onLayout=\{\(\) => opening\.current\?\.laidOut\(\)\}\s*>/.test(banner) &&
    wrapperAt > 0 && lines.every((l) => { const at = banner.indexOf(l); return at > wrapperAt && at < wrapperEnd; }) &&
    /\n {4}top: \(\n {6}<>\n {8}<IdentityBanner identity=\{item\.identity\}/.test(src);
});
check('finding 1: the sheet\'s first line (always the origin line, before the title) is one stop that says "New request: <title>." and then the line whole, and takes the focus once after its layout',
  openingOk(sheet));
check('…(mutant) the focus never sent is caught', !openingOk(mutate(sheet, "if (lineRef.current) AccessibilityInfo.sendAccessibilityEvent(lineRef.current, 'focus');", 'void lineRef;')));
check('…(mutant) the opening announcement dropped (the line spoken without the title) is caught',
  !openingOk(mutate(sheet, 'accessibilityLabel={title !== null ? sheetOpeningSpokenLabel(title, lineSpoken) : lineSpoken}', 'accessibilityLabel={lineSpoken}')));
check('…(mutant) the focus sent without waiting for the layout is caught', !openingOk(mutate(sheet, 'onLayout={() => opening.current?.laidOut()}', 'onLayout={() => undefined}')));
check('…(mutant) the warning form of the line spoken without its prefix is caught',
  !openingOk(mutate(sheet, 'const lineSpoken = warningLine ? spokenWarningText(localize(identity.message)) : identity.message;', 'const lineSpoken = identity.message;')));

// Finding 3: every approving button is an ApproveButton; `disabled` passes through untouched.
const approveOk = predicate((src) => {
  const fn = fnOf(src, 'ApproveButton');
  return fn.includes('const reasons = [frame.waitLine, frame.reachLine];') &&
    fn.includes('const reasonShown = disabled && reasons.some((reason) => reason !== null);') &&
    fn.includes('const spokenLabel = approveButtonSpokenLabel(shownTitle, disabled, reasons);') &&
    fn.includes("const available = t('wc.approve.available', { button: shownTitle });") &&
    fn.includes('announce: (message) => AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true }),') &&
    fn.includes('announcer.current?.update({ disabled, reasonShown, message: available });') &&
    /<Button\s+title=\{title\}\s+onPress=\{onPress\}\s+disabled=\{disabled\}\s+accessibilityLabel=\{spokenLabel\}\s+\/>/.test(fn) &&
    (src.match(/<ApproveButton\b/g) ?? []).length === 6 &&
    [/<ApproveButton\s+frame=\{frame\}\s+title="Approve connection"\s+onPress=\{\(\) => onApprove\(asSmart \? 'smart' : 'eoa'\)\}\s+disabled=\{smart === undefined \|\| approveLocked\}\s+\/>/,
      /(<ApproveButton frame=\{frame\} title="Sign" onPress=\{onApprove\} disabled=\{approveLocked\} \/>[\s\S]*){2}/,
      /<ApproveButton frame=\{frame\} title="Approve & send" onPress=\{onApprove\} disabled=\{approveBlocked \|\| approveLocked\} \/>/,
      /<ApproveButton frame=\{frame\} title=\{batch \? 'Approve & send batch' : 'Approve & send'\} onPress=\{onApprove\} disabled=\{!ready \|\| approveLocked\} \/>/,
      /<ApproveButton frame=\{frame\} title="Grant & install" onPress=\{onApprove\} disabled=\{!ready \|\| approveLocked\} \/>/].every((r) => r.test(src)) &&
    !/<Button title="(?:Sign|Approve & send|Approve connection|Grant & install)"/.test(src);
});
check('finding 3: each of the six approving buttons (connect, sign typed data, send, sign a message, smart-account send or batch, grant) is an ApproveButton with its own `disabled` exactly as before, handed to Button untouched; held back, it is spoken with the footer\'s reasons; available again after such a hold, that is said once, queued',
  approveOk(sheet));
check('…(mutant) the rule weakened inside the button (disabled replaced) is caught', !approveOk(mutate(sheet, '      disabled={disabled}\n      accessibilityLabel={spokenLabel}', '      disabled={false}\n      accessibilityLabel={spokenLabel}')));
check('…(mutant) the reason not exposed (the spoken label not passed) is caught',
  !approveOk(mutate(sheet, '      accessibilityLabel={spokenLabel}\n', '')));
check('…(mutant, slice p33-25d) the label handed over only while there is a reason, so that a released button would keep the old one on Android, is caught',
  !approveOk(mutate(sheet, '      accessibilityLabel={spokenLabel}\n', '      {...(disabled ? { accessibilityLabel: spokenLabel } : {})}\n')));
check('…(mutant) the reach line left out of the reasons is caught', !approveOk(mutate(sheet, 'const reasons = [frame.waitLine, frame.reachLine];', 'const reasons = [frame.waitLine];')));
check('…(mutant) the availability never announced is caught',
  !approveOk(mutate(sheet, 'announcer.current?.update({ disabled, reasonShown, message: available });', 'void available;')));
check('…(mutant) one approving button left a plain Button is caught',
  !approveOk(mutate(sheet, '<ApproveButton frame={frame} title="Grant & install" onPress={onApprove} disabled={!ready || approveLocked} />', '<Button title="Grant & install" onPress={onApprove} disabled={!ready || approveLocked} />')));
const buttonStateOk = predicate((src) => {
  const fn = fnOf(src, 'Button');
  return /accessibilityState=\{\{ disabled, \.\.\.\(selected !== undefined \? \{ selected \} : \{\}\) \}\}/.test(fn) && fn.includes('disabled={disabled}');
});
check('finding 3: the held-back state is the Button\'s accessibilityState disabled (ui/Button.tsx), unchanged', buttonStateOk(button));
check('…(mutant) the disabled state not exposed is caught', !buttonStateOk(mutate(button, 'accessibilityState={{ disabled, ', 'accessibilityState={{ ')));

// The rule of p32-1k is not weakened for anybody: nothing on the sheet asks whether a screen reader runs.
const noReaderBranch = predicate((srcs) => srcs.every((src) => !/isScreenReaderEnabled|screenReaderChanged|isAccessibilityServiceEnabled|accessibilityServiceChanged/.test(src)) &&
  srcs[0].includes('const approveLocked = identityLocked || !reach.allowed || earlierAnswerRunning;') &&
  srcs[0].includes('  const approveRequestTap = () => {\n    if (!endReachedNow() || earlierAnswerRunning) return;\n') &&
  srcs[0].includes('if (endReachedNow() && !earlierAnswerRunning) void onApprove(null, false, connectAs, undefined, identityAck);'));
check('the rule of p32-1k holds for everybody: the sheet, its provider and the provider\'s host, the components and the helpers never ask whether a screen reader runs, and approveLocked and both tap guards are as before',
  noReaderBranch([sheet, provider, host, noticeSrc, components, button, warningBox, a11ySrc]));
check('…(mutant) the rule relaxed while a screen reader runs is caught',
  !noReaderBranch([mutate(sheet, 'const approveLocked = identityLocked || !reach.allowed || earlierAnswerRunning;',
    'const screenReader = useScreenReader(AccessibilityInfo.isScreenReaderEnabled);\n  const approveLocked = identityLocked || (!reach.allowed && !screenReader) || earlierAnswerRunning;'), provider, host, noticeSrc, components, button, warningBox, a11ySrc]));
check('…(mutant) the provider\'s host asking whether a screen reader runs is caught',
  !noReaderBranch([sheet, provider, mutate(host, '  return (\n    <View style={styles.fill}>', '  void AccessibilityInfo.isScreenReaderEnabled();\n  return (\n    <View style={styles.fill}>'), noticeSrc, components, button, warningBox, a11ySrc]));

// Finding 4: every warning box on the sheet is spoken as a warning.
const warningOk = predicate((sheetSrc, compSrc) => {
  const box = fnOf(compSrc, 'WarningBox');
  const contexts = fnOf(sheetSrc, 'SheetContexts');
  const frame = fnOf(sheetSrc, 'ApprovalFrame');
  return compSrc.includes('export const WarningSpeechContext = createContext(false);') &&
    box.includes('const spokenAsWarning = useContext(WarningSpeechContext);') &&
    box.includes("const spokenProps = spokenAsWarning && typeof shown === 'string' ? { accessibilityLabel: spokenWarningText(shown) } : {};") &&
    box.includes('<Text {...spokenProps} style={[styles.warningText, { color: theme.warningText }]}>') &&
    contexts.includes('<WarningSpeechContext.Provider value={true}>{children}</WarningSpeechContext.Provider>') &&
    frame.indexOf('<SheetContexts title={title}>') < frame.indexOf('<ScrollView') && frame.indexOf('</SheetContexts>') > frame.indexOf('{frame.after}');
});
check('finding 4: inside every request frame (content and footer) a warning box is spoken "Warning: " and its whole sentence; every other screen is as before (the default is false)',
  warningOk(sheet, warningBox));
check('…(mutant) the sheet not asking for it is caught', !warningOk(mutate(sheet, '<WarningSpeechContext.Provider value={true}>', '<WarningSpeechContext.Provider value={false}>'), warningBox));
check('…(mutant) a warning box without its spoken prefix is caught', !warningOk(sheet, mutate(warningBox, '<Text {...spokenProps} style={[styles.warningText', '<Text style={[styles.warningText')));

// Finding 5: rows are one stop, the value whole; "Exactly what is signed" is a heading.
// Field hands the row's and the value's speech to the shared row (ui/DetailRow.tsx) as rowSpoken and
// valueSpoken, which the piece spreads on the row's View and on the value Text (check-ui-pieces.mjs draws it).
const rowPiece = read('ui/DetailRow.tsx');
const FIELD_ROW = 'rowSpoken={{ accessible: true, accessibilityLabel: spokenRowLabel(shownLabel, value) }}';
const FIELD_VALUE = "valueSpoken={{ importantForAccessibility: 'no', accessibilityElementsHidden: true }}";
const rowsOk = predicate((src, piece) => {
  const field = fnOf(src, 'Field');
  const card = fnOf(src, 'TypedDataSummaryCard');
  const siwe = fnOf(src, 'SiweSummaryCard');
  const hiddenValue = /<Text\s+selectable\s+importantForAccessibility="no"\s+accessibilityElementsHidden\b/;
  return field.includes(FIELD_ROW) && field.includes(FIELD_VALUE) &&
    piece.includes('<View {...rowSpoken} style=') && piece.includes('<Text selectable {...valueSpoken} style=') &&
    /accessible\s+accessibilityLabel=\{spokenRowLabel\(row\.label, row\.value\)\}/.test(card) &&
    siwe.includes('<View key={row.label} accessible accessibilityLabel={spokenRowLabel(row.label, row.value)} style={[styles.fieldRow, { borderColor: theme.border }]}>') &&
    [card, siwe].every((f) => hiddenValue.test(f)) &&
    !/withShortAddresses|spokenShortAddress|truncate\w*\(\s*(?:value|row\.value)/.test(src);
});
check('finding 5: every label-and-value row on the sheet (Field, the typed-data and purchase card rows, the sign-in rows) is one stop speaking the label and the whole value; the selectable value is hidden from screen readers only, still drawn and selectable',
  rowsOk(sheet, rowPiece));
check('…(mutant) a spoken value shortened is caught', !rowsOk(mutate(sheet, 'accessibilityLabel: spokenRowLabel(shownLabel, value)', 'accessibilityLabel: spokenRowLabel(shownLabel, withShortAddresses(value))'), rowPiece));
check('…(mutant) a row whose value is still its own stop is caught', !rowsOk(mutate(sheet, FIELD_VALUE, ''), rowPiece));
check('…(mutant) the shared row not making the row one stop is caught', !rowsOk(sheet, mutate(rowPiece, '<View {...rowSpoken} style=', '<View style=')));
check('…(mutant) the shared row not hiding the value is caught', !rowsOk(sheet, mutate(rowPiece, '<Text selectable {...valueSpoken} style=', '<Text selectable style=')));
check('…(mutant) a card row whose value is still its own stop is caught',
  !rowsOk(mutate(sheet, '            selectable\n            importantForAccessibility="no"\n            accessibilityElementsHidden\n            // A masked amount', '            selectable\n            // A masked amount'), rowPiece));
const headingOk = predicate((src) => src.includes("<Text accessibilityRole=\"header\" accessibilityLabel={tx('Exactly what is signed')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Exactly what is signed</T></Text>") &&
  src.includes("<Text accessibilityRole=\"header\" accessibilityLabel={parsed.messageText !== null ? tx('Message (exactly what is signed)')"));
check('finding 5: "Exactly what is signed" (typed data) and "Message (exactly what is signed)" (a message) are headings', headingOk(sheet));
check('…(mutant) the heading role dropped is caught', !headingOk(mutate(sheet, "<Text accessibilityRole=\"header\" accessibilityLabel={tx('Exactly what is signed')}", "<Text accessibilityLabel={tx('Exactly what is signed')}")));
check('finding 5: the raw message and the payment line are left as they were (spoken whole, not merged or shortened)',
  sheet.includes('{JSON.stringify(typedData.message, null, 2)}') && sheet.includes('{parsed.messageText ?? parsed.messageHex}') &&
    fnOf(sheet, 'SendCallsAnnotations').includes('<Text style={[styles.hint, { color: theme.text }]}>{line.text}</Text>'));

// Reject stays reachable and working: never disabled, never wrapped.
check('Reject and Decline stay plain Buttons, never disabled, seven of them as before',
  (sheet.match(/<Button title="(?:Reject|Decline)" variant="secondary" onPress=\{onReject\} \/>/g) ?? []).length === 7 && !/<Button title="(?:Reject|Decline)"[^>]*disabled/.test(sheet));

// ---------------------------------------------------------------------------
// Every switch in the app has a name (structural, through source-query.mjs)
// ---------------------------------------------------------------------------
// These checks read the syntax tree, not the text: a switch written over
// several lines, with its props in another order, or moved to another file
// under app/src is still found. The mutants are copies of the tree with one
// file replaced (an overlay), never written to disk.

/** True when a label attribute gives no spoken name: it is missing, or it is a literal that is empty, only spaces, undefined, null or false. */
const blankLabel = (label) => !label || label.text.trim() === '' || /^(undefined|null|false|(['"`])\s*\2)$/.test(label.text.trim());

/** The names of the destructured props of the top-level function `name` of `rel`, or [] when there is none. */
function propsOf(q, rel, name) {
  const fn = q.parse(rel).statements.find((st) => ts.isFunctionDeclaration(st) && st.name?.text === name);
  const param = fn?.parameters[0];
  return param && ts.isObjectBindingPattern(param.name) ? param.name.elements.map((e) => (e.propertyName ?? e.name).getText()) : [];
}

/**
 * The wrappers of a switch: a component of app/src whose <Switch> (or whose
 * element of another wrapper) takes its accessibilityLabel from a prop of the
 * component itself (`accessibilityLabel={accessibilityLabel}`, the prop named
 * as the component destructures it). The name is then given where the
 * wrapper is used, so each use of a wrapper is held to the rule a switch is.
 * Found from the switches outwards, so a wrapper of a wrapper is one too.
 * Each: { key: '<file>#<name>', rel, name, prop }.
 */
function switchWrappers(q) {
  const forwardedBy = (el) => {
    const label = el.text('accessibilityLabel');
    if (label === null || !/^[A-Za-z_$][\w$]*$/.test(label) || !el.within) return null;
    return propsOf(q, el.rel, el.within).includes(label) ? { key: `${el.rel}#${el.within}`, rel: el.rel, name: el.within, prop: label } : null;
  };
  const wrappers = new Map();
  let found = q.jsxElementsIn('src', 'Switch').map(forwardedBy).filter((w) => w !== null);
  while (found.length > 0) {
    const next = [];
    for (const w of found) {
      if (wrappers.has(w.key)) continue;
      wrappers.set(w.key, w);
      next.push(...usesOf(q, w).map(forwardedBy).filter((x) => x !== null));
    }
    found = next;
  }
  return [...wrappers.values()];
}

/** The elements of app/src that use the wrapper `w`: its own file's, and those of every file that imports it under its name. */
function usesOf(q, w) {
  return q.jsxElementsIn('src', w.name).filter((el) => el.rel === w.rel ||
    q.imports(el.rel).some((i) => !i.typeOnly && i.local === w.name && i.imported === w.name && q.resolveModule(el.rel, i.module) === w.rel));
}

/**
 * True when the switch `el` is named by the row around it rather than by a
 * label of its own: it is hidden from a screen reader
 * (importantForAccessibility="no-hide-descendants" and
 * accessibilityElementsHidden), and the element that holds it is one element
 * for a screen reader (`accessible`) with the switch role, a state that says
 * whether it is checked, and a spoken name. A screen reader then meets the row
 * as the switch, named by what the row's label says.
 */
function namedByRow(q, el) {
  if (el.text('importantForAccessibility') !== 'no-hide-descendants') return false;
  if (!['true', '{true}'].includes(el.text('accessibilityElementsHidden') ?? '')) return false;
  const row = q.parentElement(el);
  if (row === null) return false;
  return ['true', '{true}'].includes(row.text('accessible') ?? '') && row.text('accessibilityRole') === 'switch' &&
    /\bchecked\s*:/.test(row.text('accessibilityState') ?? '') && !blankLabel(row.attributes.get('accessibilityLabel'));
}

/**
 * Every <Switch> under app/src that has no spoken name (neither a label of its
 * own nor, hidden, the name of its row: namedByRow), or does not take the
 * app's colours; every use of a switch wrapper (switchWrappers) that gives it
 * no spoken name, or imports it under another name; and any Switch imported
 * under another name.
 */
function switchProblems(q) {
  const problems = [];
  const elements = q.jsxElementsIn('src', 'Switch');
  const wrappers = switchWrappers(q);
  const forwards = (el) => wrappers.some((w) => w.rel === el.rel && w.name === el.within && el.text('accessibilityLabel') === w.prop);
  const rowNamed = [];
  for (const el of elements) {
    const label = el.attributes.get('accessibilityLabel');
    const byRow = namedByRow(q, el);
    if (byRow) rowNamed.push(`${el.rel}#${el.within}`);
    if (!forwards(el) && !byRow && blankLabel(label)) problems.push(`${el.rel}:${el.line} has no accessibilityLabel`);
    if (!el.spreads.includes('switchColors(theme)')) problems.push(`${el.rel}:${el.line} does not spread switchColors(theme)`);
  }
  let uses = 0;
  for (const w of wrappers) {
    for (const el of usesOf(q, w)) {
      uses += 1;
      if (!forwards(el) && blankLabel(el.attributes.get('accessibilityLabel'))) problems.push(`${el.rel}:${el.line} (${w.name}, which names its switch from accessibilityLabel) has no accessibilityLabel`);
    }
    for (const rel of q.scanTree('src')) {
      for (const imp of q.imports(rel)) {
        if (imp.typeOnly || imp.imported !== w.name || imp.local === w.name || q.resolveModule(rel, imp.module) !== w.rel) continue;
        problems.push(`${rel}:${imp.line} imports ${w.name} as ${imp.local}, which these checks would not see`);
      }
    }
  }
  const importers = [];
  for (const rel of q.scanTree('src')) {
    for (const imp of q.imports(rel)) {
      if (imp.module !== 'react-native' || imp.imported !== 'Switch' || imp.typeOnly) continue;
      importers.push(rel);
      if (imp.local !== 'Switch') problems.push(`${rel}:${imp.line} imports Switch as ${imp.local}, which these checks would not see`);
      if (!elements.some((el) => el.rel === rel)) problems.push(`${rel} imports Switch but no <Switch> element was found in it`);
    }
  }
  return { problems, count: elements.length, files: new Set(elements.map((el) => el.rel)).size, importers: importers.length, wrappers: wrappers.map((w) => w.key), uses, rowNamed };
}

// The sheet's files that can hold JSX elements.
const SHEET_RELS = WC_SHEET_FILES.filter((rel) => rel.endsWith('.tsx'));
const CONSENT_REL = 'src/ui/ConsentSwitchRow.tsx';
const OVERRIDE_REL = 'src/ui/SimulationOverride.tsx';
const realSwitches = switchProblems(appSource);
// The shared consent row (and the "Send anyway" override built on it) is one
// element for a screen reader, named by its row; the names its users still
// pass are not spoken, so its uses are no longer held to the wrapper rule.
check(`every <Switch> under app/src has a spoken name, a label of its own or, hidden from a screen reader, the name of its row (role switch, its state, a name) (${realSwitches.count} switches in ${realSwitches.files} files, found by structure; named by their row: ${realSwitches.rowNamed.join(', ')}), and so does every use of a component that names its switch from its own accessibilityLabel (${realSwitches.uses} uses of ${realSwitches.wrappers.join(', ') || 'none'})`,
  realSwitches.count > 0 && realSwitches.problems.filter((p) => p.includes('accessibilityLabel')).length === 0 &&
    realSwitches.rowNamed.includes(`${CONSENT_REL}#ConsentSwitchRow`),
  JSON.stringify(realSwitches));
check('…and each spreads switchColors(theme); no file imports Switch under another name; every file that imports Switch has its switches found',
  realSwitches.importers === realSwitches.files && realSwitches.problems.length === 0, JSON.stringify(realSwitches.problems));

// A mutant of the sheet changes the first of its files (in the list's order) that holds `from`, the
// place where `mutate` on the sheet's joined text makes the change.
const sheetMutant = (from, to) => {
  const rel = SHEET_RELS.find((f) => appSource.text(f).includes(from));
  return rel === undefined ? null : createSourceQuery({ overlay: { [rel]: mutate(appSource.text(rel), from, to) }, base: appSource });
};
/** True when the switch check, run on the mutated tree `q`, reports a problem matching `pattern` (null `q`: the mutation was not made, so not caught). */
const caughtBySwitchCheck = (q, pattern = /has no accessibilityLabel/) => q !== null && switchProblems(q).problems.some((p) => pattern.test(p));
const consentMutant = (from, to) => {
  const m = mutate(appSource.text(CONSENT_REL), from, to);
  return m === null ? null : createSourceQuery({ base: appSource, overlay: { [CONSENT_REL]: m } });
};
check('…(mutant) the shared consent row\'s name dropped is caught (its switch, hidden, is then nameless)',
  caughtBySwitchCheck(consentMutant('      accessibilityLabel={sentence}\n', '')));
check('…(mutant) the shared consent row given an empty name is caught',
  caughtBySwitchCheck(consentMutant('accessibilityLabel={sentence}', 'accessibilityLabel=""')));
check('…(mutant) the shared consent row not one element for a screen reader is caught',
  caughtBySwitchCheck(consentMutant('      accessible\n', '')));
check('…(mutant) the shared consent row without the switch role is caught',
  caughtBySwitchCheck(consentMutant('accessibilityRole="switch"', 'accessibilityRole="none"')));
check('…(mutant) the shared consent row without its state is caught',
  caughtBySwitchCheck(consentMutant('      accessibilityState={{ checked: value }}\n', '')));
check('…(mutant) the shared consent row\'s switch not hidden from a screen reader is caught (it would be a second, nameless stop)',
  caughtBySwitchCheck(consentMutant('        importantForAccessibility="no-hide-descendants"\n', '')));
// The wrapper rule itself, on a made-up wrapper (no wrapper of the app names its switch from a prop today).
const WRAPPER_FILE = 'src/screens/MutantWrapper.tsx';
const WRAPPER = "import { Switch } from 'react-native';\nexport function Toggle({ on, setOn, theme, accessibilityLabel }) {\n  return <Switch {...switchColors(theme)} accessibilityLabel={accessibilityLabel} value={on} onValueChange={setOn} />;\n}\n";
const withWrapper = (use) => createSourceQuery({ base: appSource, overlay: { [WRAPPER_FILE]: WRAPPER, 'src/screens/MutantSwitchScreen.tsx': use } });
const wrapperUse = (label) => `import { Toggle } from './MutantWrapper';\nexport function M({ on, setOn, theme }) {\n  return <Toggle on={on} setOn={setOn} theme={theme}${label} />;\n}\n`;
check('the wrapper rule on a made-up wrapper: a use with a name is not a problem, and the wrapper is found',
  (() => {
    const r = switchProblems(withWrapper(wrapperUse(" accessibilityLabel={t('send.anyway')}")));
    return r.wrappers.includes(`${WRAPPER_FILE}#Toggle`) && r.problems.length === 0;
  })());
check('…(mutant) a use of a wrapper without its name is caught',
  caughtBySwitchCheck(withWrapper(wrapperUse(''))));
check('…(mutant) a use of a wrapper with a name given as an empty string, undefined, null or a string of spaces is caught',
  ['=""', '={undefined}', '={null}', '={" "}', '="  "'].every((value) => caughtBySwitchCheck(withWrapper(wrapperUse(` accessibilityLabel${value}`)))));
check('…(mutant) a wrapper imported under another name, which a search for its name would miss, is caught',
  caughtBySwitchCheck(withWrapper("import { Toggle as T2 } from './MutantWrapper';\nexport function M({ on, setOn, theme }) {\n  return <T2 on={on} setOn={setOn} theme={theme} accessibilityLabel=\"\" />;\n}\n"), /imports Toggle as T2/));
check('…(mutant) a switch of a screen\'s own, outside the wrappers, without its name is still caught (Send\'s smart-account switch)',
  caughtBySwitchCheck(createSourceQuery({ base: appSource, overlay: { 'src/screens/SendScreen.tsx': (() => {
    const text = appSource.text('src/screens/SendScreen.tsx');
    const at = text.indexOf('<Switch {...switchColors(theme)}');
    const end = at < 0 ? -1 : text.indexOf('/>', at);
    const sw = end < 0 ? '' : text.slice(at, end);
    return sw.includes('accessibilityLabel=') ? text.replace(sw, sw.replace(/accessibilityLabel=\{[^}]*\}\)?\}?/, '')) : text;
  })() } })));
check('…(mutant) a new switch in another file, over several lines with its props reordered and no name, is caught',
  caughtBySwitchCheck(createSourceQuery({ base: appSource, overlay: { 'src/screens/MutantSwitchScreen.tsx':
    "import { Switch } from 'react-native';\nexport function M({ on, setOn, theme }) {\n  return (\n    <Switch\n      onValueChange={setOn}\n      value={on}\n      {...switchColors(theme)}\n    />\n  );\n}\n" } })));
check('…(mutant) a new switch hidden from a screen reader in a row that is not one named switch element is caught',
  caughtBySwitchCheck(createSourceQuery({ base: appSource, overlay: { 'src/screens/MutantSwitchScreen.tsx':
    "import { Switch, View } from 'react-native';\nexport function M({ on, setOn, theme }) {\n  return (\n    <View accessible accessibilityState={{ checked: on }} accessibilityLabel=\"Name\">\n      <Switch {...switchColors(theme)} importantForAccessibility=\"no-hide-descendants\" accessibilityElementsHidden value={on} onValueChange={setOn} />\n    </View>\n  );\n}\n" } })));
check('…(mutant) a switch imported under another name, which a search for <Switch would miss, is caught',
  caughtBySwitchCheck(createSourceQuery({ base: appSource, overlay: { 'src/screens/MutantSwitchScreen.tsx':
    "import { Switch as Toggle } from 'react-native';\nexport function M({ on, setOn }) {\n  return <Toggle value={on} onValueChange={setOn} />;\n}\n" } }), /imports Switch as Toggle/));

// The two switches of the dApp sheet: the spoken name is the sentence drawn beside the switch, in English and in Spanish.
// Both are drawn by the shared consent row (src/ui/ConsentSwitchRow.tsx), which names the row with the sentence of its
// `textKey` and draws that same sentence beside the switch (check-ui-pieces.mjs draws it, in both languages); the
// "Send anyway" one through SimulationOverride, whose textKey is read from its file. The accessibilityLabel the sheet
// still passes is not spoken.
/** The sentence each consent switch of the sheet shows and is named by, by the state it holds. */
const SHEET_SENTENCES = { overrideSimulation: 'send.anyway', acknowledged: 'wc.identity.approveAnyway' };
/**
 * For each consent switch of the sheet (a ConsentSwitchRow or SimulationOverride element): the state it holds and
 * the string-table id of the sentence drawn beside it and spoken as its name, or null for the id when the row does
 * not name itself with the sentence it draws.
 */
function sheetSwitchNames(q) {
  const overrideKey = q.jsxElements(OVERRIDE_REL, 'ConsentSwitchRow')[0]?.attributes.get('textKey')?.text ?? null;
  const consent = q.text(CONSENT_REL);
  const row = q.jsxElements(CONSENT_REL, 'Switch').map((el) => q.parentElement(el))[0] ?? null;
  const sentenceText = q.jsxElements(CONSENT_REL, 'Text').some((el) => el.childText === '{sentence}');
  const namesItself = consent.includes('const sentence = t(textKey);') && row !== null && row.text('accessibilityLabel') === 'sentence' && sentenceText;
  return SHEET_RELS.flatMap((rel) => [...q.jsxElements(rel, 'ConsentSwitchRow'), ...q.jsxElements(rel, 'SimulationOverride')].sort((a, b) => a.line - b.line)).map((el) => {
    const shownId = !namesItself ? null : el.tag === 'SimulationOverride' ? overrideKey : (el.attributes.get('textKey')?.text ?? null);
    return { line: el.line, value: el.text('value'), shownId, english: shownId !== null && shownId in en ? en[shownId] : null };
  });
}
const nameMatchesText = (q) => {
  const rows = sheetSwitchNames(q);
  // Exactly the two switches, one of each (the sheet's files place them in either order).
  const ok = rows.length === 2 && rows.map((r) => r.value).sort().join() === 'acknowledged,overrideSimulation' &&
    rows.every((r) => r.shownId === SHEET_SENTENCES[r.value] && r.english !== null && ['en', 'es'].every((lang) => {
      setActiveLanguage(lang);
      const said = t(r.shownId);
      setActiveLanguage('en');
      return said.trim() !== '' && (lang !== 'en' || said === r.english);
    }));
  return { ok, rows };
};
const sheetNames = nameMatchesText(appSource);
check('the dApp sheet\'s two consent switches ("Send anyway" and the identity-risk acknowledgement) are each one element named by the very sentence shown beside it, from the string table, in English and in Spanish',
  sheetNames.ok, JSON.stringify(sheetNames.rows));
check('…(mutant) the identity-risk row drawing another sentence beside its switch is caught',
  (() => {
    const q = sheetMutant('textKey="wc.identity.approveAnyway"', 'textKey="send.anyway"');
    return q !== null && !nameMatchesText(q).ok;
  })());
check('…(mutant) SimulationOverride drawing another sentence beside its switch is caught',
  (() => {
    const text = appSource.text(OVERRIDE_REL);
    const m = mutate(text, 'textKey="send.anyway"', 'textKey="send.anyway.label"');
    return m !== null && !nameMatchesText(createSourceQuery({ base: appSource, overlay: { [OVERRIDE_REL]: m } })).ok;
  })());
check('…(mutant) the consent row named by its textKey instead of the sentence it draws is caught',
  (() => {
    const q = consentMutant('accessibilityLabel={sentence}', 'accessibilityLabel={textKey}');
    return q !== null && !nameMatchesText(q).ok;
  })());
check('…(mutant) the consent row drawing its textKey untranslated beside the switch is caught',
  (() => {
    const q = consentMutant('const sentence = t(textKey);', 'const sentence = textKey;');
    return q !== null && !nameMatchesText(q).ok;
  })());

// ---------------------------------------------------------------------------
// Every spoken attribute is built from the string table (structural)
// ---------------------------------------------------------------------------
// A `spoken` attribute becomes a row's accessibilityLabel as it is
// (screens/StakingViews.tsx Row), so English written into it stays English in
// Spanish. These checks walk the syntax tree of every file under app/src and
// look at each `spoken` attribute's value, at every place whose text becomes
// part of the spoken sentence: the value itself, both branches of a ?: and
// both sides of +, ?? and ||, the parts and placeholders of a template, and
// the values of the placeholders object given to t() or tx(). A row folded
// under "Details" (src/ui/row-detail-item.ts rowDetailItem) is given its
// spoken sentence as the `spoken` property of its first argument, which
// becomes the row's accessibilityLabel the same way, so that property is
// looked at too. A string
// literal there that holds a letter is English written outside the table,
// unless it is the first argument of t() or tx() (a table id or a table text
// the compiler checks) or of localize() with a text that is an English table
// entry. The arguments of any other call (a helper such as
// handleOwnerRowSpoken('smart', …), whose 'smart' is a kind, not text), a
// variable and a property cannot be judged here and are not looked into.

/** The letter-bearing literals that end up, as written, in the text of an expression without coming from the string table. */
function untranslatedLiterals(expr) {
  const found = [];
  const english = new Set(Object.values(en));
  const lettered = (text) => /\p{L}/u.test(text);
  const visit = (n) => {
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n)) return visit(n.expression);
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      if (lettered(n.text)) found.push(n.text);
      return;
    }
    if (ts.isTemplateExpression(n)) {
      for (const part of [n.head, ...n.templateSpans.map((span) => span.literal)]) if (lettered(part.text)) found.push(part.text);
      n.templateSpans.forEach((span) => visit(span.expression));
      return;
    }
    if (ts.isConditionalExpression(n)) {
      visit(n.whenTrue);
      visit(n.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(n) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(n.operatorToken.kind)) {
      visit(n.left);
      visit(n.right);
      return;
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['t', 'tx', 'localize'].includes(n.expression.text) && n.arguments.length > 0) {
      const [first, params] = n.arguments;
      const literal = ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first);
      if (!literal || (n.expression.text === 'localize' && !english.has(first.text))) visit(first);
      if (params && ts.isObjectLiteralExpression(params)) {
        for (const prop of params.properties) if (ts.isPropertyAssignment(prop)) visit(prop.initializer);
      }
    }
    // Any other call, an identifier or a property: its text cannot be judged here.
  };
  visit(expr);
  return found;
}

/** Whether `n` is a property of the object literal given as the first argument of rowDetailItem(). */
function isRowDetailItemProperty(n) {
  const object = n.parent;
  const call = object?.parent;
  return ts.isObjectLiteralExpression(object) && call && ts.isCallExpression(call) && call.arguments[0] === object &&
    ts.isIdentifier(call.expression) && call.expression.text === 'rowDetailItem';
}

/** Every `spoken` attribute (and `spoken` property of a folded row) under app/src: where it is, its value's normalized text, and what it holds outside the table. */
function spokenAttributes(q) {
  const out = [];
  q.scanTree('src', (rel, sf) => {
    const walk = (n) => {
      const attribute = ts.isJsxAttribute(n) && n.name.getText(sf) === 'spoken';
      const property = ts.isPropertyAssignment(n) && n.name.getText(sf) === 'spoken' && isRowDetailItemProperty(n);
      if (attribute || property) {
        const init = n.initializer;
        const expr = init && ts.isJsxExpression(init) ? init.expression : init;
        const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
        out.push({ rel, line, text: expr ? expr.getText(sf) : '', english: expr ? untranslatedLiterals(expr) : [] });
      }
      ts.forEachChild(n, walk);
    };
    walk(sf);
  });
  return out;
}
const spokenProblems = (q) => spokenAttributes(q).filter((a) => a.english.length > 0).map((a) => `${a.rel}:${a.line} ${JSON.stringify(a.english)}`);
{
  const all = spokenAttributes(appSource);
  const problems = spokenProblems(appSource);
  check(`every spoken attribute under app/src is built from the string table: no bare string literal and no English written in a template (${all.length} attributes in ${new Set(all.map((a) => a.rel)).size} files, found by structure)`,
    all.length >= 30 && problems.length === 0, JSON.stringify(problems));
}
const SPOKEN_FILES = { bridge: 'src/screens/BridgeScreen.tsx', staking: 'src/screens/StakingScreen.tsx', lend: 'src/screens/LendScreen.tsx' };
const FROM_SPOKEN = "spoken={`${t('send.row.from')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}`}";
const OWNER_SPOKEN = "spoken={`${t('send.aa.row.owner')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}`}";
/** The owner and "From account" rows of Lend and Staking, folded under "Details": the same sentences as the `spoken` property of rowDetailItem's argument. */
const OWNER_SPOKEN_ITEM = "spoken: `${t('send.aa.row.owner')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}`";
const FROM_SPOKEN_ITEM = "spoken: `${t('send.row.from')}: ${activeAccount?.name ?? t('settings.unknown')}, ${spokenShortAddress(account.address)}`";
const withFile = (rel, from, to) => {
  const text = readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
  const m = mutate(text, from, to);
  return m === null ? null : createSourceQuery({ base: appSource, overlay: { [rel]: m } });
};
/** True when the spoken check, run on the mutated tree `q`, reports a problem in `rel` (null `q`: the mutation was not made, so not caught). */
const caughtBySpokenCheck = (q, rel) => q !== null && spokenProblems(q).some((p) => p.startsWith(`${rel}:`));
check('…(mutant) a Bridge account row\'s spoken label written in English again (the old template) is caught',
  caughtBySpokenCheck(withFile(SPOKEN_FILES.bridge, FROM_SPOKEN, "spoken={`From account: ${activeAccount?.name ?? 'unknown'}, ${spokenShortAddress(account.address)}`}"), SPOKEN_FILES.bridge));
check('…(mutant) a Staking owner row\'s spoken label given as a bare string literal is caught',
  caughtBySpokenCheck(withFile(SPOKEN_FILES.staking, OWNER_SPOKEN_ITEM, "spoken: 'Owner account (signs)'"), SPOKEN_FILES.staking));
check('…(mutant) only the fallback name put back as the English literal "unknown" is caught',
  caughtBySpokenCheck(withFile(SPOKEN_FILES.lend, OWNER_SPOKEN_ITEM, "spoken: `${t('send.aa.row.owner')}: ${activeAccount?.name ?? 'unknown'}, ${spokenShortAddress(account.address)}`"), SPOKEN_FILES.lend));
check('…(mutant) the label joined with + from an English literal, or written as a template without placeholders, is caught',
  caughtBySpokenCheck(withFile(SPOKEN_FILES.lend, OWNER_SPOKEN_ITEM, "spoken: 'Owner account (signs): ' + (activeAccount?.name ?? t('settings.unknown'))"), SPOKEN_FILES.lend) &&
    caughtBySpokenCheck(withFile(SPOKEN_FILES.bridge, OWNER_SPOKEN, 'spoken={`Owner account (signs)`}'), SPOKEN_FILES.bridge));
check('…(mutant) English text in a placeholder of t() is caught',
  caughtBySpokenCheck(withFile(SPOKEN_FILES.bridge, FROM_SPOKEN, "spoken={t('wc.approve.available', { button: 'From account' })}"), SPOKEN_FILES.bridge));
check('…(mutant) a localize() of a text that is not a table entry is caught; one of a table entry is not',
  caughtBySpokenCheck(withFile(SPOKEN_FILES.staking, FROM_SPOKEN_ITEM, "spoken: localize('From the account')"), SPOKEN_FILES.staking) &&
    !caughtBySpokenCheck(withFile(SPOKEN_FILES.staking, FROM_SPOKEN_ITEM, "spoken: localize('From account')"), SPOKEN_FILES.staking));
check('…(mutant) a new screen whose row speaks an English template over several lines is caught',
  caughtBySpokenCheck(createSourceQuery({ base: appSource, overlay: { 'src/screens/MutantSpokenScreen.tsx':
    "import { Row } from './StakingViews';\nexport function M({ total, theme }) {\n  return (\n    <Row\n      label=\"Total\"\n      value={total}\n      spoken={`Total: ${\n        total\n      }`}\n      theme={theme}\n    />\n  );\n}\n" } }), 'src/screens/MutantSpokenScreen.tsx'));

// The nine account rows of the Bridge, Staking and Lend confirms: each spoken label, evaluated from its source, is in
// English word for word the sentence it was before, and in Spanish the table's words; the row's visible label, value
// and address line are the same attributes as before. Lend's three and Staking's three are folded under "Details": each is a call of
// rowDetailItem whose first argument holds the same label (through tx), value, address line and spoken sentence.
/** The rowDetailItem calls of a file, each as the row's props: { rel, text(name), attributes } like a JSX element's. */
function rowDetailItemRows(q, rel) {
  const sf = q.parse(rel);
  const out = [];
  const walk = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'rowDetailItem' && n.arguments[0] && ts.isObjectLiteralExpression(n.arguments[0])) {
      const props = new Map();
      const attributes = new Map();
      for (const p of n.arguments[0].properties) {
        if (!ts.isPropertyAssignment(p)) continue;
        const name = p.name.getText(sf);
        const init = p.initializer;
        // A label given through tx() of a string literal is shown as that table text, as a string attribute is.
        const viaTx = ts.isCallExpression(init) && ts.isIdentifier(init.expression) && init.expression.text === 'tx' && init.arguments.length === 1 && ts.isStringLiteral(init.arguments[0]);
        props.set(name, viaTx ? init.arguments[0].text : init.getText(sf));
        attributes.set(name, { kind: viaTx ? 'string' : 'expression' });
      }
      out.push({ rel, text: (name) => props.get(name), attributes });
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return out;
}
{
  const OLD = {
    'send.row.from': (name, address) => `From account: ${name ?? 'unknown'}, ${spokenShortAddress(address)}`,
    'send.aa.row.owner': (name, address) => `Owner account (signs): ${name ?? 'unknown'}, ${spokenShortAddress(address)}`,
  };
  const VISIBLE = { 'send.row.from': 'From account', 'send.aa.row.owner': 'Owner account (signs)' };
  const rows = Object.values(SPOKEN_FILES).flatMap((rel) =>
    [...appSource.jsxElements(rel, 'Row'), ...rowDetailItemRows(appSource, rel)].filter((el) => /t\('(send\.row\.from|send\.aa\.row\.owner)'\)/.test(el.text('spoken') ?? '')));
  const ADDRESS_9 = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94';
  const speak = (el, account) => {
    // The attribute's expression is plain JavaScript; it is run with the screen's names bound to the real helpers.
    const fn = new Function('t', 'spokenShortAddress', 'activeAccount', 'account', `return (${el.text('spoken')});`);
    return fn(t, spokenShortAddress, account, { address: ADDRESS_9 });
  };
  const idOf = (el) => /t\('(send\.row\.from|send\.aa\.row\.owner)'\)/.exec(el.text('spoken'))[1];
  const perFile = Object.values(SPOKEN_FILES).map((rel) => rows.filter((el) => el.rel === rel).map(idOf).join(','));
  check('the nine account rows are found: in each of Bridge, Staking and Lend two "From account" rows and one "Owner account (signs)" row',
    rows.length === 9 && perFile.every((ids) => ids === 'send.row.from,send.row.from,send.aa.row.owner'), JSON.stringify(perFile));
  setActiveLanguage('en');
  const english = rows.map((el) => [{ name: 'Savings' }, undefined].map((acc) => ({ now: speak(el, acc), before: OLD[idOf(el)](acc?.name, ADDRESS_9) })));
  check('…in English each says word for word what it said before, with a name and with none ("unknown")',
    english.every((pair) => pair.every((x) => x.now === x.before)), JSON.stringify(english[0]));
  setActiveLanguage('es');
  const spanish = rows.map((el) => [speak(el, { name: 'Ahorros' }), speak(el, undefined)]);
  setActiveLanguage('en');
  check('…in Spanish each is spoken with the table\'s words ("Cuenta de origen" / "Cuenta propietaria (firma)", "desconocido"), no English word left',
    spanish.every(([named, unnamed], i) => {
      const id = idOf(rows[i]);
      const label = id === 'send.row.from' ? 'Cuenta de origen' : 'Cuenta propietaria (firma)';
      const short = spokenShortAddress(ADDRESS_9);
      return named === `${label}: Ahorros, ${short}` && unnamed === `${label}: desconocido, ${short}` && !/From account|Owner account|unknown/.test(named + unnamed);
    }), JSON.stringify(spanish.slice(0, 3)));
  check('…nothing a sighted user sees changes: each row\'s visible label is the same English table text, its value and its address line the same expressions',
    rows.every((el) => el.attributes.get('label')?.kind === 'string' && el.text('label') === VISIBLE[idOf(el)] && el.text('value') === "activeAccount?.name ?? '—'" && el.text('sub') === 'account.address'));
}

console.log('');
console.log(`check-sheet-a11y: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
