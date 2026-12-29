// Entirely OFFLINE: the Settings screen was split into section components
// (src/screens/settings/<Name>Section.tsx and a few shared files), and then
// made an index: the route component src/screens/SettingsScreen.tsx draws one
// row per group, and each row opens a sub-screen of its own (a route written
// under src/screens/settings/, the sub-screens of screen-parts.mjs) that draws
// the group's sections. Both steps are meant to move code and nothing else:
// every section a user saw is still drawn, once, with the same props from the
// same sources. This suite shows it against a record of the one scroll taken
// before the move (fixtures/settings-split-before.json), asked over every
// part of the screen (screen-parts.mjs).
//
// The PLACES that draw sections are the route component's scroll (the index)
// and the element each sub-screen returns. The rules:
//
//   1. the index: the route component's scroll draws the rows of INDEX_ROWS,
//      in two blocks and in that order, each opening its route with a navigate
//      call naming it as a string and drawing its title from the entry listed
//      (the Danger zone's row drawn as dangerous), then the line under the
//      sections from before; and each sub-screen of GROUPS is the route its
//      row opens, its root is the scroll listed in ROOTS, and it draws exactly
//      the children GROUPS lists, in that order (a section moved to another
//      group, dropped or drawn twice fails here by name);
//   1'. every child of the scroll before is drawn exactly once by the places
//      together, a new section's element read as the JSX it returns: none is
//      lost, none is drawn twice, in one place or in two, and none changed
//      (the split of DeveloperSection is read as the one child it was, see
//      SPLIT below);
//   2. every other JSX element of the screen (in the rows, the PIN section,
//      the custom networks section and the rest) exists once, in the function
//      of the same name, with the same text;
//   3. every named function and handler that existed before has its text from
//      before (the handlers of the route component from before now stand in
//      the place that draws their readers: each is found in at least one
//      place, and in more than one only where COPIES lists it), and nothing
//      new is defined but the section components and the places;
//   3'. the statements of the places before their return are the route
//      component's statements from before: each statement of a place is one
//      of them, as it was, or a narrowing of one (`const { a, b } = e;` where
//      the statement before took more names from the same e), or is listed in
//      NEW_STATEMENTS or CHANGED_STATEMENTS; every statement from before is in
//      some place (a destructuring by the names it bound, each taken in some
//      place or listed in NAMES_LEFT); the statements of a place keep the
//      order they had; a statement in more than one place is listed in
//      COPIES; and each statement FOCUS lists stands in its place;
//   4. every style of the stylesheet exists once, with the same properties;
//      a font size or weight named by a step of the type scale
//      (`typeScale.<step>.fontSize` or `.fontWeight`, imported from
//      src/theme-tokens.ts) is read as the number or weight that
//      fixtures/type-scale.json records as `before` for that place, provided
//      the list has the place, names that same step for it, and, where the
//      step draws another size than before, records the move with a row of
//      the look review's table and that size as `now` (check-type-scale.mjs
//      holds the list and its rows to their rules); a weight named so must be
//      the weight from before;
//   5. every string written in the screen (each string id, sentence and
//      value) is still written, as often as before; only import paths differ,
//      and the strings of what rules 1 and 3' hold by their exact text are
//      not counted again (the index's rows, the roots of the places, the
//      listed new statements and each further copy of a statement or
//      handler from before);
//   6. the wallet's wipe is taken from useWallet() once, as before;
//   7. each component the scroll drew before (the section components, the
//      account list, the records backup, the language and app lock sections)
//      is drawn by exactly one element in all of the parts, a plain child of
//      one place (never under a condition, never inside another element); each
//      new section component is handed every value it reads as a prop of the
//      same name (`x={x}`), and does nothing before its return but read the
//      theme and the string accessor;
//   7'. each of those components is handed the props it was handed before,
//      each from the same sources: the expression handed and every name it
//      reads, in turn, as declared in the component of the place that draws it
//      or at the top of that place's file (an import as the file it resolves
//      to), comments left out, against fixtures/settings-sections-before.json;
//   7''. every sub-screen can be opened from Settings: a navigate or push
//      call names its route, as a string, in a place that can be opened;
//   8. the state that several sections share stays the own state of the place
//      that draws each section that reads it, declared there once, and is
//      handed to it (the COUPLINGS list below);
//   9. each place listed in STRING_TABLE_MOVES is found exactly once, the
//      text before it names is in the record, and the entry it asks for shows
//      what the removed constant showed, in English and in Spanish (a place
//      that hands on the entry's English with translateIn('en', …) shows the
//      constant's value itself in both).
//
// Beside the rules over the record, the suite holds what the index adds:
// each section anchor is laid out once, on the sub-screen whose route takes
// it (ANCHORS); every caller that opens a screen of Settings opens what
// CALLERS says, one check per caller; every route the index opens is on
// both allow lists of wallet/watch-only.ts; every "Settings → …" path in the
// string tables names an index row and, after it, what that row's
// sub-screen draws (PATH_EXCEPTIONS names the entries that still hold an
// old path, each with its reason); the sentences that send the user to
// Settings carry their path (SENT_TO_SETTINGS); and the row component
// (src/ui/ListRow.tsx) is read by a screen reader as a button with its title
// and value.
//
// The differences the suite allows, and nothing else:
//
//   - spacing and line breaks (each run of white space is read as one space);
//   - import declarations (a moved file imports from its new folder);
//   - `export` in front of a function that moved to a file of its own;
//   - the new section components themselves (their element in a place,
//     the parameter list, the type of their props, `const theme =
//     useTheme();` and `const { … } = useI18n();` before their return);
//   - the places themselves: the index's rows and its own statements
//     (NEW_STATEMENTS), each sub-screen's function, parameters, props type
//     and root (ROOTS), and the anchor marker GROUPS lists;
//   - a string that is a type (the route name in the type of the screen's
//     navigation prop, which a section's props now name as well);
//   - a section that was drawn under a condition in the scroll returns that
//     same conditional expression (`{c ? <View>…</View> : null}`) and is drawn
//     without one;
//   - where code stands: in which file, and where in a file;
//   - DeveloperSection split in two (SPLIT): NetworkChoiceSection draws the
//     network part on the Networks sub-screen, DeveloperSection keeps the rest;
//     read together, in the order SPLIT gives, they are the one child before;
//   - a text the grouping made false, changed in a section and written back
//     as it was before the rules read the tree (TEXT_CHANGES: the sessions
//     section's title and a path that said "above");
//   - the step of the wipe that hid the revealed phrase, which is gone with
//     the phrase's state from the Danger zone's place (CHANGED_STATEMENTS);
//   - a font size or weight of the stylesheet named by a step of the type
//     scale, under the conditions of rule 4 (it also counts, for rule 5, as
//     the weight string it replaced);
//   - a sentence that a wallet module exported as an English constant, which
//     the screen showed translated and which now lives only in the string
//     table, asked of the table instead: each such place is listed in
//     STRING_TABLE_MOVES with its text now and its text before, and rule 9
//     holds it to the record of check-wallet-words.mjs
//     (fixtures/wallet-words-before.json): the entry it asks for is the one
//     the constant was recorded as, its English is the constant's value, and
//     its Spanish is what the translating sink made of that value. A place
//     whose constant reached a receiver that shows it untranslated asks for the
//     entry's English with translateIn('en', …) instead, so it hands on the
//     constant's value in both languages; rule 9 then holds its English only.
//     Each listed place is written back as it was before the other rules read
//     the tree.
//   - the title of a device prompt (the system's fingerprint, face or
//     passcode prompt) that the screen wrote as an English literal or took
//     from an English constant, asked of the string table instead: each such
//     place is listed in DEVICE_PROMPT_MOVES with its text now, its text
//     before and the English; rule 9 holds the entry it asks for to that
//     English, with a Spanish draft beside it (the prompt now follows the
//     app's language, which it did not before), and the place is written
//     back as it was, with the constant's declaration where the screen
//     declared it.
//
// Each rule is shown to catch a planted mutant, planted in the tree as it is
// (in memory; nothing is written). A mutant that cannot be built (its anchor
// is gone) is a FAIL line, never a silent pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-settings-split.mjs
//
// The fixture was taken from the tree before the move with
//   node scripts/check-settings-split.mjs --record <the app folder of that tree>
// which reads only that folder; running it again on a checkout of the same
// commit gives the same file. The record of the props and their sources was
// taken, the same way, from the tree of one scroll with the section components:
//   node scripts/check-settings-split.mjs --record-sections <the app folder of that tree>
// and amended by name where the index changed what it records: DeveloperSection
// split in two, and the Danger zone's wipe step without the revealed phrase.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { check, failed, passed } from './harness.mjs';
import { appSource, createSourceQuery } from './source-query.mjs';
import { callSites, functionIn, mutantCaught, removed, screenParts, subScreens, subScreensReached } from './screen-parts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_DIR = join(HERE, '..');
const FIXTURE_FILE = join(HERE, 'fixtures', 'settings-split-before.json');
const SECTIONS_FILE = join(HERE, 'fixtures', 'settings-sections-before.json');
/** The components the scroll drew before Settings has sub-screens, with the sources of each prop (rule 7'). */
const SECTIONS_BEFORE = existsSync(SECTIONS_FILE) ? JSON.parse(readFileSync(SECTIONS_FILE, 'utf8')) : { components: {} };
/** The places whose font size names a step of the type scale, with the size and weight each had before and has now. */
const TYPE_SCALE_LIST = JSON.parse(readFileSync(join(HERE, 'fixtures', 'type-scale.json'), 'utf8'));
const { typeScale: SCALE } = await import('../src/theme-tokens.ts');
const TOKENS_REL = 'src/theme-tokens.ts';
/** The record of the wallet layer's English constants, each with its string id and its English (check-wallet-words.mjs). */
const WALLET_WORDS_RECORD = JSON.parse(readFileSync(join(HERE, 'fixtures', 'wallet-words-before.json'), 'utf8'));
/** The string table's accessors that rule 9 reads entries with (a mutant hands in others). */
const LANGUAGE = await import('../src/i18n/index.ts');
const SCREEN = 'Settings';
const COMPONENT = 'SettingsScreen';
const ROOT = 'ScrollView';
const norm = (text) => text.replace(/\s+/g, ' ').trim();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** What a section may do before its return: read the theme and the string accessor. */
const SECTION_PREAMBLE = /^(const theme = useTheme\(\);|const \{ (?:t|tx|localize)(?:, (?:t|tx|localize))* \} = useI18n\(\);)$/;

/**
 * The places where a sentence that a wallet module exported as an English
 * constant is now asked of the string table: [file, the text now, the text
 * before, the constant (or the constants, in the order the text now asks
 * for their ids), and, where the text before read the constant in a value
 * handed to a section, the import declaration of the constant that is written
 * back with it]. The text before shows the constant through a sink
 * that translates it (WarningBox, localize, T), so the screen showed the table's
 * entry for it in either language; the text now asks for that entry by id.
 * A place whose text now asks for the English with translateIn('en', id)
 * hands on the constant's value itself, in either language (its receiver also
 * shows it untranslated).
 */
const STRING_TABLE_MOVES = [
  ['src/screens/settings/CustomNetworksSection.tsx', "<WarningBox>{t('settings.custom.readOnly')}</WarningBox>", '<WarningBox>{CUSTOM_NETWORKS_READ_ONLY_MESSAGE}</WarningBox>', 'CUSTOM_NETWORKS_READ_ONLY_MESSAGE'],
  ['src/screens/settings/CustomNetworksSection.tsx', "{t('settings.custom.symbolNote')}", '{localize(NATIVE_SYMBOL_NOTE)}', 'NATIVE_SYMBOL_NOTE'],
  ['src/screens/settings/BackupSection.tsx', "{t('settings.multisig.listHint')}", '{localize(MULTISIG_LIST_HINT)}', 'MULTISIG_LIST_HINT'],
  ['src/screens/settings/MultisigSection.tsx', "{t('settings.multisig.blurb')}", '{localize(MULTISIG_SETTINGS_BLURB)}', 'MULTISIG_SETTINGS_BLURB'],
  ['src/screens/settings/SpendingLimitsSection.tsx', "{t('settings.section.spending')}", '<T>{SPENDING_SECTION_TITLE}</T>', 'SPENDING_SECTION_TITLE'],
  ['src/screens/settings/SpendingLimitsSection.tsx', "{t('settings.spending.hint')}", '{localize(SPENDING_SETTINGS_HINT)}', 'SPENDING_SETTINGS_HINT'],
  ['src/screens/settings/SpendingLimitsSection.tsx', "{t('settings.spending.honesty')}", '{localize(SPENDING_HONESTY_SENTENCE)}', 'SPENDING_HONESTY_SENTENCE'],  ['src/screens/settings/NetworkEndpointsSection.tsx', "{t('settings.insecureEndpoint')}", '{localize(INSECURE_ENDPOINT_MESSAGE)}', 'INSECURE_ENDPOINT_MESSAGE'],
  ['src/screens/settings/HistoryIndexerSection.tsx', "{t('settings.insecureEndpoint')}", '{localize(INSECURE_ENDPOINT_MESSAGE)}', 'INSECURE_ENDPOINT_MESSAGE'],
  ['src/screens/settings/NftIndexerSection.tsx', "{t('settings.insecureEndpoint')}", '{localize(INSECURE_ENDPOINT_MESSAGE)}', 'INSECURE_ENDPOINT_MESSAGE'],
  ['src/screens/settings/AccountAbstractionSection.tsx', "{t('settings.insecureEndpoint')}", '{localize(INSECURE_ENDPOINT_MESSAGE)}', 'INSECURE_ENDPOINT_MESSAGE'],
  ['src/screens/settings/PasskeySection.tsx', "{t('settings.passkey.explanation')}", '{localize(PASSKEY_EXPLANATION)}', 'PASSKEY_EXPLANATION'],
  ['src/screens/settings/PasskeySection.tsx', "{t('settings.passkey.risk')}", '{localize(PASSKEY_SELF_CALL_RISK)}', 'PASSKEY_SELF_CALL_RISK'],
  ['src/screens/settings/PasskeySection.tsx', "{t('settings.passkey.audit')}", '{localize(PASSKEY_AUDIT_NOTE)}', 'PASSKEY_AUDIT_NOTE'],
  ['src/screens/settings/ScreenProtectionSection.tsx', "accessibilityLabel={t('settings.screenProtection.switch')}", 'accessibilityLabel={localize(SCREEN_PROTECTION_SWITCH_LABEL)}', 'SCREEN_PROTECTION_SWITCH_LABEL'],
  ['src/screens/settings/ScreenProtectionSection.tsx', "{t('settings.screenProtection.switch')}", '<T>{SCREEN_PROTECTION_SWITCH_LABEL}</T>', 'SCREEN_PROTECTION_SWITCH_LABEL'],
  ['src/screens/settings/ScreenProtectionSection.tsx', "{t('settings.screenProtection.platform')}", '<T>{SCREEN_PROTECTION_PLATFORM_NOTE}</T>', 'SCREEN_PROTECTION_PLATFORM_NOTE'],
  ['src/screens/settings/ScreenProtectionSection.tsx', "{t('settings.screenProtection.always')}", '<T>{SCREEN_PROTECTION_ALWAYS_NOTE}</T>', 'SCREEN_PROTECTION_ALWAYS_NOTE'],
  ['src/screens/settings/DeveloperSection.tsx', "accessibilityLabel={t('settings.dev.minFee.switch')}", 'accessibilityLabel={localize(MINIMUM_FEE_REHEARSAL_SWITCH_LABEL)}', 'MINIMUM_FEE_REHEARSAL_SWITCH_LABEL'],
  ['src/screens/settings/DeveloperSection.tsx', "{t('settings.dev.minFee.switch')}", '{localize(MINIMUM_FEE_REHEARSAL_SWITCH_LABEL)}', 'MINIMUM_FEE_REHEARSAL_SWITCH_LABEL'],
  ['src/screens/settings/DeveloperSection.tsx', "{t('settings.dev.minFee.hint')}", '{localize(MINIMUM_FEE_REHEARSAL_HINT)}', 'MINIMUM_FEE_REHEARSAL_HINT'],
  ['src/screens/settings/WalletConnectSection.tsx', "label: translateIn('en', 'settings.wc.clear.label'),", 'label: WC_PROJECT_ID_CLEAR_LABEL,', 'WC_PROJECT_ID_CLEAR_LABEL'],
  ['src/screens/settings/WalletConnectSection.tsx', "accessibilityLabel: t('settings.wc.clear.a11y'),", 'accessibilityLabel: WC_PROJECT_ID_CLEAR_A11Y_LABEL,', 'WC_PROJECT_ID_CLEAR_A11Y_LABEL'],
  ['src/screens/settings/WalletConnectSection.tsx', "confirmTitle: t('settings.wc.clear.title'),", 'confirmTitle: WC_PROJECT_ID_CLEAR_CONFIRM_TITLE,', 'WC_PROJECT_ID_CLEAR_CONFIRM_TITLE'],
  ['src/screens/settings/WalletConnectSection.tsx', "confirmMessage: t('settings.wc.clear.message'),", 'confirmMessage: WC_PROJECT_ID_CLEAR_CONFIRM_MESSAGE,', 'WC_PROJECT_ID_CLEAR_CONFIRM_MESSAGE'],
  ['src/screens/settings/AppPinSection.tsx', "accessibilityLabel={t('settings.appLock.switch')}", 'accessibilityLabel={localizeText(APP_LOCK_SWITCH_LABEL)}', 'APP_LOCK_SWITCH_LABEL'],
  ['src/screens/settings/AppPinSection.tsx', "{t('settings.appLock.switch')}", '{localizeText(APP_LOCK_SWITCH_LABEL)}', 'APP_LOCK_SWITCH_LABEL'],
  ['src/screens/settings/AppPinSection.tsx', "{t('settings.appLock.kindLabel')}", '{localizeText(APP_LOCK_KIND_CHOICE_LABEL)}', 'APP_LOCK_KIND_CHOICE_LABEL'],
  ['src/screens/settings/AppPinSection.tsx', "{localizeText(appPinOn ? copy.onStatus : t('settings.appLock.offStatus'))}", '{localizeText(appPinOn ? copy.onStatus : APP_LOCK_OFF_STATUS)}', 'APP_LOCK_OFF_STATUS'],
  ['src/screens/settings/AppPinSection.tsx', "{t('settings.appLock.strength')}", '{localizeText(LOCK_STRENGTH_NOTE)}', 'LOCK_STRENGTH_NOTE'],
  ['src/screens/settings/AppPinSection.tsx', "{t('settings.appLock.passphraseAdvice')}", '{localizeText(PASSPHRASE_ADVICE)}', 'PASSPHRASE_ADVICE'],
  ['src/screens/settings/AppPinSection.tsx', "{t('settings.appLock.keyboardNote')}", '{localizeText(PASSPHRASE_KEYBOARD_NOTE)}', 'PASSPHRASE_KEYBOARD_NOTE'],
  ['src/screens/settings/AppPinSection.tsx', "{t('settings.appLock.backupNote')}", '{localizeText(APP_LOCK_BACKUP_NOTE)}', 'APP_LOCK_BACKUP_NOTE'],
  ['src/screens/settings/AppPinSection.tsx', "{t('settings.duress.funding')}", '{localizeText(DURESS_FUNDING_NOTE)}', 'DURESS_FUNDING_NOTE'],
  ['src/screens/settings/AppPinSection.tsx', "{t('settings.appLock.sameKind')}", '{localizeText(LOCK_SAME_KIND_NOTE)}', 'LOCK_SAME_KIND_NOTE'],
  ['src/screens/settings/AppPinSection.tsx', "{t('settings.appLock.noCopy')}", '{localizeText(PASSPHRASE_NO_COPY_NOTE)}', 'PASSPHRASE_NO_COPY_NOTE'],
  ['src/screens/settings/AppPinSection.tsx', "end(translateIn('en', 'settings.appLock.backupMismatch'), true);", 'end(PIN_BACKUP_MISMATCH, true);', 'PIN_BACKUP_MISMATCH'],
  ['src/screens/settings/PrivacySection.tsx', "{settingsLockKind === 'phr' ? t('settings.autoLock.hintWithPassphrase') : t('settings.autoLock.hintWithPin')}",
    "<T>{settingsLockKind === 'phr' ? AUTO_LOCK_HINT_WITH_PASSPHRASE : AUTO_LOCK_HINT_WITH_PIN}</T>", ['AUTO_LOCK_HINT_WITH_PASSPHRASE', 'AUTO_LOCK_HINT_WITH_PIN']],
  ['src/screens/settings/PrivacySection.tsx', "{settingsLockKind === 'phr' ? t('settings.autoLock.withPassphraseNote') : t('settings.autoLock.withPinNote')}",
    "<T>{settingsLockKind === 'phr' ? AUTO_LOCK_WITH_PASSPHRASE_NOTE : AUTO_LOCK_WITH_PIN_NOTE}</T>", ['AUTO_LOCK_WITH_PASSPHRASE_NOTE', 'AUTO_LOCK_WITH_PIN_NOTE']],
  ['src/screens/settings/ScreenProtectionSection.tsx', "{settingsLockKind === 'phr' ? t('settings.screenProtection.withPassphrase') : t('settings.screenProtection.withPin')}",
    "<T>{settingsLockKind === 'phr' ? SCREEN_PROTECTION_WITH_PASSPHRASE_NOTE : SCREEN_PROTECTION_WITH_PIN_NOTE}</T>", ['SCREEN_PROTECTION_WITH_PASSPHRASE_NOTE', 'SCREEN_PROTECTION_WITH_PIN_NOTE']],
  ['src/screens/settings/ScreenProtectionSection.tsx', "{settingsLockKind === 'phr' ? t('settings.notifications.offWithPassphrase') : t('settings.notifications.offWithPin')}",
    "<T>{settingsLockKind === 'phr' ? NOTIFICATIONS_OFF_WITH_PASSPHRASE : NOTIFICATIONS_OFF_WITH_PIN}</T>", ['NOTIFICATIONS_OFF_WITH_PASSPHRASE', 'NOTIFICATIONS_OFF_WITH_PIN']],
  ['src/screens/settings/PhraseProtectionSection.tsx', "title={protecting ? 'Protecting…' : t('settings.protect.titleButton')}", "title={protecting ? 'Protecting…' : PROTECT_BUTTON_TITLE}", 'PROTECT_BUTTON_TITLE'],
  ['src/screens/settings/SettingsAccountsScreen.tsx', "// The protect message, extended when imported keys move too.\n    Alert.alert(t('settings.protect.title'), ",
    '// PROTECT_CONFIRM_MESSAGE, extended when imported keys move too.\n    Alert.alert(localize(PROTECT_CONFIRM_TITLE), ', 'PROTECT_CONFIRM_TITLE',
    // onProtect is handed to PhraseProtectionSection, and the props rule reads where each name it reads came from.
    "import { PROTECT_CONFIRM_TITLE } from '../../wallet/phrase-protection-copy';"],
];

/**
 * Tree `q` with each text of `changes` (TEXT_CHANGES) written back as it was
 * before: { q, problems }. A text not found exactly once in its file is a
 * problem and is left as it is, so the other rules see it as well.
 */
function textChangesWrittenBack(q, changes) {
  const problems = [];
  const texts = new Map();
  for (const [rel, now, was] of changes) {
    const text = texts.get(rel) ?? q.text(rel);
    const found = text.split(now).length - 1;
    if (found !== 1) {
      problems.push(`${rel}: the changed text ${JSON.stringify(now)} is found ${found} times, not once`);
      continue;
    }
    texts.set(rel, text.replace(now, was));
  }
  return { q: texts.size === 0 ? q : q.withOverlay(Object.fromEntries(texts)), problems };
}

/**
 * Tree `q` with each place of `moves` written back as it was: { q, problems }.
 * A place is written back only when its text now is found exactly once in its
 * file, its text before is in the record's elements, in the children of its
 * scroll or in a function or statement of the screen it holds, and the id it
 * asks for is the one `record` gives the constant (a place that shows one of
 * several constants names them in a list and asks for their ids in order),
 * with the constant's English as its English entry and, in Spanish, what
 * localize made of that English. A place that fails any of these is a problem
 * and is left as it is, so the other rules see it as well.
 */
function movesWrittenBack(q, before, moves, record, { translateIn, localizeIn } = LANGUAGE) {
  const problems = [];
  const texts = new Map();
  for (const [rel, now, was, constant, importBack] of moves) {
    const where = `${rel}: ${now}`;
    const text = texts.get(rel) ?? q.text(rel);
    const found = text.split(now).length - 1;
    if (found !== 1) { problems.push(`${where} is found ${found} times, not once`); continue; }
    // The text before is in the record's elements, or in a function or statement of the screen it holds.
    const recordedTexts = [...before.jsx, ...before.scroll, ...before.statements, ...Object.values(before.functions)];
    if (!recordedTexts.some((e) => e.includes(norm(was)))) { problems.push(`${where}: the record holds no element with ${was}`); continue; }
    // A place may show one of several constants (`c ? A : B`): it asks for their ids in the same order.
    const constants = Array.isArray(constant) ? constant : [constant];
    const askedIds = [...now.matchAll(/\bt\('([^']+)'\)/g)].map((m) => m[1]);
    // The English handed on as it is (translateIn('en', …)): the constant's value in both languages.
    const english = askedIds.length === 0;
    const ids = english ? [...now.matchAll(/\btranslateIn\('en', '([^']+)'\)/g)].map((m) => m[1]) : askedIds;
    if (ids.length === 0) { problems.push(`${where}: it asks for no string id`); continue; }
    if (ids.length !== constants.length) { problems.push(`${where} asks for ${ids.length} ids for ${constants.length} constants (${constants.join(', ')})`); continue; }
    const wrong = ids.map((id, i) => {
      const c = constants[i];
      const recorded = record.constants[c];
      if (!recorded) return `${where}: the record of the wallet's words has no constant ${c}`;
      if (recorded.key !== id) return `${where} asks for ${id}; ${c} was recorded as ${recorded.key}`;
      if (translateIn('en', id) !== recorded.en) return `${where}: the English entry of ${id} is not the value recorded for ${c}`;
      if (!english && translateIn('es', id) !== localizeIn('es', recorded.en)) return `${where}: the Spanish entry of ${id} is not what localize made of ${c}`;
      return null;
    }).filter((x) => x !== null);
    if (wrong.length > 0) { problems.push(...wrong); continue; }
    // A place whose text before read the constant in a value handed to a section (a handler) also writes back the
    // constant's import, so the props rule resolves the name as it was recorded.
    texts.set(rel, `${importBack ? `${importBack}\n` : ''}${text.replace(now, was)}`);
  }
  return { q: texts.size === 0 ? q : q.withOverlay(Object.fromEntries(texts)), problems };
}

/**
 * The places where the title of a device prompt, an English literal or an
 * English constant before, is asked of the string table: [file, the text
 * now, the text before, the English, and the declaration of the constant
 * where the file declared it before (written back with it)]. Before, the
 * prompt showed the English in both languages; now it shows the entry in the
 * app's language, so only its English is held to the text before.
 */
const DEVICE_PROMPT_MOVES = [
  ['src/screens/settings/SettingsAccountsScreen.tsx', "requireLocalAuth(t('prompt.phrase.reveal'), { kind: 'phrase' })", "requireLocalAuth('Reveal recovery phrase', { kind: 'phrase' })", 'Reveal recovery phrase'],
  ['src/screens/settings/CustomNetworksSection.tsx', "requireLocalAuth(t('prompt.customNetwork.remove'))", "requireLocalAuth('Remove the network and its spending limits')", 'Remove the network and its spending limits'],
  // The constant was an export of wallet/duress.ts, which the record does not hold; the prompt sweep of the slice
  // recorded its value as the English the device showed.
  ['src/screens/settings/AppPinSection.tsx', "openPhrase(t('prompt.appLock.backup'))", 'openPhrase(PIN_BACKUP_PROMPT)', 'Confirm your recovery phrase backup'],
  ['src/screens/settings/AppPinSection.tsx', "openPhrase(t('prompt.appLock.passphraseCheck'))", 'openPhrase(PASSPHRASE_PHRASE_CHECK_PROMPT)', 'Check the new passphrase against your recovery phrase',
    "const PASSPHRASE_PHRASE_CHECK_PROMPT = 'Check the new passphrase against your recovery phrase';"],
];

/**
 * Tree `q` with each place of `moves` (DEVICE_PROMPT_MOVES) written back as it
 * was: { q, problems }. A place is written back only when its text now is
 * found exactly once in its file, its text before is in the record's
 * elements, in the children of its scroll or in a function or statement of
 * the screen it holds, it asks for one id, the English entry of that id is
 * the English listed (which the text before or the declaration written back
 * holds as a literal, where the file held it), and the Spanish entry is a
 * draft of its own. A place that fails any of these is a problem and is left
 * as it is, so the other rules see it as well.
 */
function promptMovesWrittenBack(q, before, moves, { translateIn } = LANGUAGE) {
  const problems = [];
  const texts = new Map();
  for (const [rel, now, was, english, declarationBack] of moves) {
    const where = `${rel}: ${now}`;
    const text = texts.get(rel) ?? q.text(rel);
    const found = text.split(now).length - 1;
    if (found !== 1) { problems.push(`${where} is found ${found} times, not once`); continue; }
    const recordedTexts = [...before.jsx, ...before.scroll, ...before.statements, ...Object.values(before.functions)];
    if (!recordedTexts.some((e) => e.includes(norm(was)))) { problems.push(`${where}: the record holds no element with ${was}`); continue; }
    const ids = [...now.matchAll(/\bt\('([^']+)'\)/g)].map((m) => m[1]);
    if (ids.length !== 1) { problems.push(`${where} asks for ${ids.length} ids, not one`); continue; }
    const [id] = ids;
    const literal = `'${english}'`;
    if (!was.includes(literal) && !(declarationBack ?? '').includes(literal) && !/^[^']*\([A-Z_]+\)$/.test(was)) {
      problems.push(`${where}: neither the text before nor the declaration written back holds ${literal}`);
      continue;
    }
    if (translateIn('en', id) !== english) { problems.push(`${where}: the English entry of ${id} is not the prompt's English before ("${english}")`); continue; }
    if (translateIn('es', id) === english) { problems.push(`${where}: the Spanish entry of ${id} is the English (no draft)`); continue; }
    texts.set(rel, `${declarationBack ? `${declarationBack}\n` : ''}${text.replace(now, was)}`);
  }
  return { q: texts.size === 0 ? q : q.withOverlay(Object.fromEntries(texts)), problems };
}

/**
 * The state several sections share: the name a place declares, and the
 * sections it must be handed to; each reader's place must declare it once.
 * The places' own handlers that read or write the same state (the reveal for
 * `revealed` in the Accounts and backup sub-screen, the wipe dialog for
 * appPinOn, settingsLockKind and importedNames in the Danger zone's, the
 * scroll to a section for onSectionLayout in the Networks and the Prices and
 * swaps sub-screens) stay in their places, where the other rules of this
 * suite and check-wipe-check.mjs read them. evmChain is read in three places
 * (Tokens and contacts, Networks, Developer), each taking it from usePrefs().
 */
const COUPLINGS = [
  ['revealed', ['BackupSection']],
  ['setRevealed', ['BackupSection']],
  ['onReveal', ['BackupSection']],
  ['importedNames', ['BackupSection']],
  ['protectionView', ['PhraseProtectionSection']],
  ['onProtect', ['PhraseProtectionSection']],
  ['phraseState', ['ReadinessSection']],
  ['appPinOn', ['PrivacySection', 'ScreenProtectionSection']],
  ['settingsLockKind', ['PrivacySection', 'ScreenProtectionSection']],
  ['onSectionLayout', ['NetworkEndpointsSection', 'HistoryIndexerSection', 'NftIndexerSection']],
  ['accounts', ['NetworkEndpointsSection', 'HistoryIndexerSection', 'NftIndexerSection', 'SwapsSection']],
  ['evmEndpoints', ['HistoryIndexerSection', 'NftIndexerSection', 'AccountAbstractionSection']],
  ['evmChain', ['TokensSection', 'DeveloperSection', 'NetworkChoiceSection']],
  ['testNetwork', ['NetworkChoiceSection']],
  ['setTestNetwork', ['NetworkChoiceSection']],
];

/**
 * The index's rows, in two blocks, in the order drawn: [the string id of the
 * row's title, the route the row opens, the value drawn on the row (the
 * expression handed as `value`, or null for none), drawn as dangerous].
 */
const INDEX_ROWS = [
  [
    ['settings.group.accounts', 'SettingsAccounts', 'accountsValue', false],
    ['settings.section.privacySecurity', 'SettingsPrivacy', 'lockValue', false],
    ['settings.group.networks', 'SettingsNetworks', 'evmChain.label', false],
    ['receive.smart.label', 'SettingsSmartAccount', null, false],
    ['settings.group.connections', 'SettingsConnections', null, false],
    ['settings.group.tokens', 'SettingsTokens', null, false],
    ['settings.group.prices', 'SettingsPrices', 'pricesValue', false],
    ['settings.language.title', 'SettingsLanguage', 'languageValue', false],
  ],
  [
    ['settings.section.readiness', 'SettingsReadiness', null, false],
    ['settings.section.developer', 'SettingsDeveloper', null, false],
    ['settings.section.danger', 'SettingsDanger', null, true],
  ],
];
/** The index's rows as one list. */
const INDEX_ROUTES = INDEX_ROWS.flat().map(([, route]) => route);
/** The last child of the index: the line under the sections from before (the last child of the scroll before). */
const INDEX_FOOT = 30;

/**
 * The sub-screens, in the order of the index's rows: [route, component, the
 * children its scroll draws, in order]. A child is a component's tag, or a
 * marker { tag, code } that the place draws itself (held by its code, comments
 * left out): the empty view whose layout is the anchor of the Swaps section.
 * The mandate's place in the Smart account sub-screen is a comment only.
 */
const SWAPS_ANCHOR_CODE = "<View style={{ marginTop: -styles.content.gap }} onLayout={(e) => onSectionLayout('swaps', e.nativeEvent.layout.y + styles.content.gap)} />";
const GROUPS = [
  ['SettingsAccounts', 'SettingsAccountsScreen', ['AccountsSection', 'BackupSection', 'RecordsBackupSection', 'PhraseProtectionSection', 'ProveOwnershipSection']],
  ['SettingsPrivacy', 'SettingsPrivacyScreen', ['PrivacySection', 'ScreenProtectionSection', 'AppPinSection', 'SpendingLimitsSection']],
  ['SettingsNetworks', 'SettingsNetworksScreen', ['NetworkChoiceSection', 'NetworkEndpointsSection', 'HistoryIndexerSection', 'NftIndexerSection']],
  ['SettingsSmartAccount', 'SettingsSmartAccountScreen', ['AccountAbstractionSection', 'UpgradeAccountSection', 'SessionKeysSection', 'GuardiansSection', 'PasskeySection', 'MultisigSection']],
  ['SettingsConnections', 'SettingsConnectionsScreen', ['WalletConnectSection', 'AppsSection']],
  ['SettingsTokens', 'SettingsTokensScreen', ['TokensSection', 'TokenApprovalsSection', 'ContactsSection']],
  ['SettingsPrices', 'SettingsPricesScreen', ['PricesSection', { tag: 'View', code: SWAPS_ANCHOR_CODE }, 'SwapsSection']],
  ['SettingsLanguage', 'SettingsLanguageScreen', ['LanguageSection']],
  ['SettingsReadiness', 'SettingsReadinessScreen', ['ReadinessSection']],
  ['SettingsDeveloper', 'SettingsDeveloperScreen', ['DeveloperSection']],
  ['SettingsDanger', 'SettingsDangerScreen', ['DangerZoneSection']],
];

/**
 * The opening tag of each place's scroll (its code, comments left out). The
 * scroll before was the first; a sub-screen with a section anchor keeps it
 * whole, one whose sections have text fields keeps all but the anchor's
 * parts (and the ref where a section scrolls it), and the others take the
 * plain scroll.
 */
const SCROLL_BEFORE = '<ScrollView ref={scrollRef} style={screenStyle(theme)} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets onScrollBeginDrag={() => { pendingSection.current = null; }} >';
const SCROLL_FIELDS = '<ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets >';
const SCROLL_FIELDS_REF = '<ScrollView ref={scrollRef} style={screenStyle(theme)} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets >';
const SCROLL_PLAIN = '<ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>';
const ROOTS = {
  SettingsScreen: SCROLL_PLAIN,
  SettingsAccountsScreen: SCROLL_FIELDS,
  SettingsPrivacyScreen: SCROLL_FIELDS_REF,
  SettingsNetworksScreen: SCROLL_BEFORE,
  SettingsSmartAccountScreen: SCROLL_FIELDS,
  SettingsConnectionsScreen: SCROLL_FIELDS,
  SettingsTokensScreen: SCROLL_PLAIN,
  SettingsPricesScreen: SCROLL_BEFORE,
  SettingsLanguageScreen: SCROLL_PLAIN,
  SettingsReadinessScreen: SCROLL_PLAIN,
  SettingsDeveloperScreen: SCROLL_PLAIN,
  SettingsDangerScreen: SCROLL_PLAIN,
};

/**
 * DeveloperSection split in two: NetworkChoiceSection draws the network part
 * on the Networks sub-screen, DeveloperSection the rest on the Developer
 * sub-screen. Read together they are the one child before: DeveloperSection's
 * element (its first child the title "Developer"), then NetworkChoiceSection's
 * children up to and including the first that names `until` (the layer-1
 * cost note), then DeveloperSection's other children, then the rest of
 * NetworkChoiceSection's.
 */
const SPLIT = { whole: 'DeveloperSection', network: 'NetworkChoiceSection', until: 'l1CostInGas' };

/**
 * Texts the grouping made false, changed in a section and written back as
 * they were before the rules read the tree: [file, the text now, the text
 * before, why].
 */
const TEXT_CHANGES = [
  ['src/screens/settings/SessionKeysSection.tsx', '<T>Sessions</T>', '<T>Session keys</T>', 'the one name for sessions, as the screen it opens and Home call it'],
  ['src/screens/settings/AccountAbstractionSection.tsx', '(see\n          Settings → Mainnet readiness)', '(see\n          Mainnet readiness above)', 'Mainnet readiness is on a sub-screen of its own, no longer above this section'],
];

/**
 * Statements and handlers from before that stand in more than one place:
 * [the first name the statement binds (a handler's name), or `code:` and the
 * start of the statement's text where it binds none; the places]. Each copy
 * has the text from before; each place keeps the state its sections read
 * (the anchors in the two sub-screens with anchored sections, the endpoints
 * where the indexers and Account Abstraction read them, the phrase's
 * protection where the reveal and the readiness list read it), and the index
 * keeps the screen-protection retry, the lock's kind, the device check's
 * availability and the swap key's state for its row values.
 */
const PLACES_WITH_ANCHORS = ['SettingsNetworksScreen', 'SettingsPricesScreen'];
const COPIES = [
  ['theme', ['SettingsScreen', 'SettingsAccountsScreen', 'SettingsPrivacyScreen', 'SettingsNetworksScreen', 'SettingsSmartAccountScreen', 'SettingsConnectionsScreen',
    'SettingsTokensScreen', 'SettingsPricesScreen', 'SettingsLanguageScreen', 'SettingsReadinessScreen', 'SettingsDeveloperScreen', 'SettingsDangerScreen']],
  ['scrollRef', [...PLACES_WITH_ANCHORS, 'SettingsPrivacyScreen']],
  ['scrollToSection', [...PLACES_WITH_ANCHORS, 'SettingsPrivacyScreen']],
  ['pendingSection', PLACES_WITH_ANCHORS],
  ['requestedSection', PLACES_WITH_ANCHORS],
  ['sectionOffsets', PLACES_WITH_ANCHORS],
  ['code:useEffect(() => { pendingSection.current = requestedSection;', PLACES_WITH_ANCHORS],
  ['onSectionLayout', PLACES_WITH_ANCHORS],
  ['importedAccounts', ['SettingsAccountsScreen', 'SettingsDangerScreen']],
  ['importedNames', ['SettingsAccountsScreen', 'SettingsDangerScreen']],
  ['settingsLockKind', ['SettingsScreen', 'SettingsPrivacyScreen', 'SettingsDangerScreen']],
  ['code:useFocusEffect( useCallback(() => { void appScreenProtection().retryIfFailed();', ['SettingsScreen', 'SettingsPrivacyScreen']],
  ['authAvailable', ['SettingsScreen', 'SettingsPrivacyScreen']],
  ['code:useEffect(() => { let cancelled = false; localAuthAvailable()', ['SettingsScreen', 'SettingsPrivacyScreen']],
  ['endpoints', ['SettingsNetworksScreen', 'SettingsSmartAccountScreen']],
  ['reloadEndpoints', ['SettingsNetworksScreen', 'SettingsSmartAccountScreen']],
  ['code:useEffect(() => { reloadEndpoints(); }, [reloadEndpoints, testNetwork]);', ['SettingsNetworksScreen', 'SettingsSmartAccountScreen']],
  ['evmEndpoints', ['SettingsNetworksScreen', 'SettingsSmartAccountScreen']],
  ['swapConfig', ['SettingsScreen', 'SettingsPricesScreen']],
  ['reloadSwapConfig', ['SettingsScreen', 'SettingsPricesScreen']],
  ['protection', ['SettingsAccountsScreen', 'SettingsReadinessScreen']],
  ['reloadProtection', ['SettingsAccountsScreen', 'SettingsReadinessScreen']],
  ['code:useFocusEffect(reloadProtection);', ['SettingsAccountsScreen', 'SettingsReadinessScreen']],
];
/** The places COPIES lists for a statement's or a handler's key, or null. */
function copiesOf(key) {
  const row = COPIES.find(([m]) => (m.startsWith('code:') ? key.startsWith(m.slice(5)) : key === m));
  return row ? row[1] : null;
}

/** The places' own statements, which the scroll before did not have: [place, the statement's code]. */
const NEW_STATEMENTS = [
  // The index's row values (Accounts and backup, Privacy & security, Prices and swaps, Language).
  ['SettingsScreen', 'const { activeAccount, accountListUnreadable } = useWallet();'],
  // The swap key is read again whenever the index comes back into view, so that its row follows a key saved on the
  // Prices and swaps sub-screen (before, the one screen held both and read it once).
  ['SettingsScreen', 'useFocusEffect(reloadSwapConfig);'],
  ['SettingsScreen', 'const languageChoice = React.useSyncExternalStore(appLanguage().subscribe, appLanguage().choice, appLanguage().choice);'],
  ['SettingsScreen', "const accountsValue = accountListUnreadable ? t('settings.index.accounts.unreadable') : (activeAccount?.name ?? null);"],
  ['SettingsScreen', "const autoLockTime = autoLockMs === 60_000 ? t('settings.autoLock.1min') : autoLockMs === 300_000 ? t('settings.autoLock.5min') : null;"],
  ['SettingsScreen', "const lockValue = appPinOn ? t(settingsLockKind === 'phr' ? 'settings.index.lock.passphrase' : 'settings.index.lock.pin') : authAvailable !== true ? null : autoLockTime !== null ? t('settings.index.lock.auto', { time: autoLockTime }) : t('settings.index.lock.off');"],
  ['SettingsScreen', "const pricesValue = [ showFiat ? null : t('settings.index.prices.fiatOff'), swapConfig !== null && !swapConfig.apiKey ? t('settings.index.prices.swapsOff') : null, ].filter((part) => part !== null).join(' · ');"],
  ['SettingsScreen', "const languageValue = languageChoice === 'system' ? t('settings.index.language.system', { language: t(language === 'es' ? 'settings.language.es' : 'settings.language.en') }) : t(languageChoice === 'es' ? 'settings.language.es' : 'settings.language.en');"],
];

/** Statements from before whose text the move changed: [place, before, now, why]. */
const CHANGED_STATEMENTS = [
  ['SettingsDangerScreen', 'const wipeNow = async () => { setRevealed(null); await wipe(); };', 'const wipeNow = async () => { await wipe(); };',
    'the revealed phrase lives in the Accounts and backup sub-screen, which is not mounted under the Danger zone opened from the index; this place declares no such state'],
];

/** Names that a destructuring before bound and no place takes now, each with why. */
const NAMES_LEFT = {};

/** Statements that must stand in a place (the reads on focus): [place, the statement's code]. */
const FOCUS = [
  // The screen protection's retry runs whenever the index comes into view, as it did for the one screen, and whenever
  // the Privacy & security sub-screen does, which draws the protection's switch and status.
  ['SettingsScreen', 'useFocusEffect( useCallback(() => { void appScreenProtection().retryIfFailed(); }, []), );'],
  ['SettingsPrivacyScreen', 'useFocusEffect( useCallback(() => { void appScreenProtection().retryIfFailed(); }, []), );'],
  // Where the phrase is kept is read on focus where it is shown: the reveal and its protection, and the readiness list.
  ['SettingsAccountsScreen', 'useFocusEffect(reloadProtection);'],
  ['SettingsReadinessScreen', 'useFocusEffect(reloadProtection);'],
];

// ---------------------------------------------------------------------------
// Reading a tree
// ---------------------------------------------------------------------------

function walk(node, visit) {
  if (visit(node) === false) return;
  ts.forEachChild(node, (child) => walk(child, visit));
}

const isJsx = (n) => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n);

/** A named function: a declaration, or a const whose value is a function (also through useCallback / useMemo). */
function functionName(n) {
  if (ts.isFunctionDeclaration(n) && n.name) return n.name.text;
  if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
    let init = n.initializer;
    while (ts.isCallExpression(init) && init.arguments.length > 0 && /^(useCallback|useMemo)$/.test(init.expression.getText())) init = init.arguments[0];
    if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return n.name.text;
  }
  return null;
}

/** The names of the named functions around a node, outermost first, joined by '/'. */
function keyOf(node) {
  const names = [];
  for (let p = node; p; p = p.parent) {
    const name = functionName(p);
    if (name) names.unshift(name);
  }
  return names.join('/');
}

/** A function's text without `export` in front of it. */
function functionText(n) {
  const text = n.getText();
  return norm(text.replace(/^export\s+(default\s+)?/, ''));
}

/** The expression a function returns at the end of its body, with its parentheses taken off. */
function returnedExpression(fn) {
  let e = null;
  if (fn.body && ts.isBlock(fn.body)) {
    const last = fn.body.statements.at(-1);
    e = last && ts.isReturnStatement(last) ? last.expression : null;
  } else if (fn.body) {
    e = fn.body;
  }
  while (e && ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

/** The function node of a named function (the declaration, or the const's function value). */
function functionNode(n) {
  if (ts.isFunctionDeclaration(n)) return n;
  let init = n.initializer;
  while (ts.isCallExpression(init)) init = init.arguments[0];
  return init;
}

/** `typeScale.<step>.<property>` as { step, property }, or null. */
function stepReference(node) {
  if (!ts.isPropertyAccessExpression(node)) return null;
  const inner = node.expression;
  if (!ts.isPropertyAccessExpression(inner) || !ts.isIdentifier(inner.expression) || inner.expression.text !== 'typeScale') return null;
  if (node.name.text !== 'fontSize' && node.name.text !== 'fontWeight') return null;
  return { step: inner.name.text, property: node.name.text };
}

/**
 * The text of one style of a stylesheet (`<sheet>.<name>` in `rel`) with each
 * step of the type scale it names written as the number or weight the
 * type-scale list records as `before` for that place: { text, weights,
 * problems }. `weights` are the weight strings so written back (rule 5 reads
 * them as the strings they replaced). A step the list does not name for the
 * place, a place the list does not hold, a size drawn other than before
 * without a move the list records with a row, and a weight drawn other than
 * before are problems; the step is then left as written, so that the style's
 * text also differs from the record.
 */
function styleAsBefore(q, rel, sheet, name, node, list, scale) {
  const refs = [];
  walk(node, (n) => {
    const ref = stepReference(n);
    if (ref) refs.push({ node: n, ...ref });
    return ref === null;
  });
  const problems = [];
  const weights = [];
  if (refs.length === 0) return { text: node.getText(), weights, problems };
  const imported = q.imports(rel).find((i) => i.local === 'typeScale' && !i.typeOnly);
  if (!imported || imported.imported !== 'typeScale' || q.resolveModule(rel, imported.module) !== TOKENS_REL) problems.push(`${rel} names typeScale, which it does not import from ${TOKENS_REL}`);
  const where = `${rel} ${sheet}.${name}`;
  const place = list.places.find((p) => p.file === rel && p.place === `${sheet}.${name}`);
  const start = node.getStart();
  let text = node.getText();
  for (const ref of [...refs].reverse()) {
    const written = `typeScale.${ref.step}.${ref.property}`;
    if (!place) {
      problems.push(`${where} names ${written}; the type-scale list has no such place`);
      continue;
    }
    if (place.step !== ref.step) {
      problems.push(`${where} names ${written}; the type-scale list says ${place.step}`);
      continue;
    }
    let shown;
    if (ref.property === 'fontSize') {
      const drawn = scale[ref.step]?.fontSize;
      if (drawn !== place.before.fontSize && (typeof place.row !== 'string' || place.row === '' || place.now.fontSize !== drawn)) {
        problems.push(`${where} is drawn at ${drawn} by ${written}, not at ${place.before.fontSize} as before, and the type-scale list records no move of it to ${drawn} with a row of the table`);
        continue;
      }
      shown = String(place.before.fontSize);
    } else {
      const drawn = scale[ref.step]?.fontWeight;
      if (place.before.fontWeight === undefined || drawn !== place.before.fontWeight) {
        problems.push(`${where} is drawn at weight ${drawn} by ${written}; before it was ${place.before.fontWeight}`);
        continue;
      }
      shown = `'${place.before.fontWeight}'`;
      weights.push(place.before.fontWeight);
    }
    text = text.slice(0, ref.node.getStart() - start) + shown + text.slice(ref.node.end - start);
  }
  return { text, weights, problems };
}

/** The children of a JSX element other than white space, or null for anything else. */
function elementChildren(e) {
  return e && ts.isJsxElement(e) ? e.children.filter((c) => !(ts.isJsxText(c) && c.getText().trim() === '')) : null;
}

/**
 * The one child that SPLIT's two sections were before, as the text the
 * drawn rule compares: { text, problem }. text is null when neither part is
 * drawn (a tree before the split); a problem when only one is, or when the
 * two cannot be read together as SPLIT says.
 */
function splitWhole(sections) {
  const dev = sections.get(SPLIT.whole);
  const net = sections.get(SPLIT.network);
  if (!net) return { text: null, problem: null };
  if (!dev) return { text: null, problem: `${SPLIT.network} is drawn and ${SPLIT.whole} is not` };
  const dk = elementChildren(dev.returned);
  const nk = elementChildren(net.returned);
  if (!dk || !nk || dk.length === 0) return { text: null, problem: `${SPLIT.whole} or ${SPLIT.network} does not return one element with children` };
  if (dev.returned.openingElement.getText() !== net.returned.openingElement.getText()) {
    return { text: null, problem: `${SPLIT.network}'s element is not opened as ${SPLIT.whole}'s is` };
  }
  const k = nk.findIndex((c) => c.getText().includes(SPLIT.until));
  if (k < 0) return { text: null, problem: `${SPLIT.network} draws no child that names ${SPLIT.until}` };
  const order = [dk[0], ...nk.slice(0, k + 1), ...dk.slice(1), ...nk.slice(k + 1)];
  return { text: norm(`${dev.returned.openingElement.getText()} ${order.map((c) => c.getText()).join(' ')} ${dev.returned.closingElement.getText()}`), problem: null };
}

/**
 * The reading of the screen in tree `q`. `before` is the record of the screen
 * before the move (null when recording): a function of the parts whose name
 * the record does not hold, and which the scroll draws as a direct child, is a
 * NEW section component. `list` and `scale` are the type-scale list and the
 * type scale its steps are read with (rule 4).
 */
function readTree(q, before, list = TYPE_SCALE_LIST, scale = SCALE) {
  const parts = screenParts(q, SCREEN);
  const named = [];
  for (const rel of parts) {
    walk(q.parse(rel), (n) => {
      const name = functionName(n);
      if (name) named.push({ rel, node: n, key: keyOf(n), name });
      return true;
    });
  }
  const keys = new Map();
  for (const f of named) {
    if (!keys.has(f.key)) keys.set(f.key, []);
    keys.get(f.key).push(f);
  }
  const component = (keys.get(COMPONENT) ?? [])[0];
  if (!component) throw new Error(`no ${COMPONENT} in the parts`);
  let scroll = null;
  walk(component.node, (n) => {
    if (scroll) return false;
    if (ts.isJsxElement(n) && n.openingElement.tagName.getText() === ROOT) {
      scroll = n;
      return false;
    }
    return true;
  });
  if (!scroll) throw new Error(`no <${ROOT}> in ${COMPONENT}`);
  // The places that draw sections: the route component's scroll, then the element each sub-screen returns.
  const places = [{ name: COMPONENT, route: SCREEN, fn: functionNode(component.node), rel: component.rel, root: scroll }];
  for (const sub of subScreens(q, SCREEN)) {
    const def = functionIn(q, parts, sub.component);
    const root = returnedExpression(def.node);
    if (!root || !(ts.isJsxElement(root) || ts.isJsxFragment(root))) throw new Error(`the sub-screen ${sub.component} returns no element with children`);
    places.push({ name: sub.component, route: sub.route, fn: def.node, rel: def.rel, root });
  }
  const oldNames = before ? new Set(Object.keys(before.functions)) : null;
  const sections = new Map(); // name -> { def, element, returned, place }, for the first place that draws it
  const scrollChildren = [];
  const sectionUses = [];
  const drawn = []; // { place, text }: every child of every place, a new section's element read as the JSX it returns
  const components = []; // { tag, element, place }: every child of a place that is a component of the app
  for (const place of places) {
    for (const child of place.root.children) {
      if (ts.isJsxText(child) && child.getText().trim() === '') continue;
      const opening = ts.isJsxSelfClosingElement(child) ? child : ts.isJsxElement(child) ? child.openingElement : null;
      const tag = opening ? opening.tagName.getText() : null;
      const defs = tag && oldNames && !oldNames.has(tag) ? keys.get(tag) ?? [] : [];
      let text;
      if (defs.length === 1) {
        const def = defs[0];
        const e = returnedExpression(functionNode(def.node));
        sectionUses.push(tag);
        if (!sections.has(tag)) sections.set(tag, { def, element: child, returned: e, place });
        text = e === null ? `(${tag} returns nothing)` : norm(isJsx(e) ? e.getText() : `{${e.getText()}}`);
      } else {
        text = norm(child.getText());
      }
      drawn.push({ place: place.name, text, tag });
      if (place.root === scroll) scrollChildren.push(text);
      // A component of the app (a function of the parts, or imported from a file of the app) drawn here.
      if (tag && /^[A-Z][A-Za-z0-9]*$/.test(tag)) {
        const imported = q.imports(place.rel).find((i) => i.local === tag && !i.typeOnly);
        if ((keys.get(tag) ?? []).length > 0 || (imported && q.resolveModule(place.rel, imported.module) !== null)) components.push({ tag, element: child, place });
      }
    }
  }
  // DeveloperSection split in two (SPLIT): its two parts are read together as the one child they were.
  const split = splitWhole(sections);
  if (split.text !== null) {
    const at = drawn.filter((d) => d.tag === SPLIT.whole || d.tag === SPLIT.network);
    for (const d of at) drawn.splice(drawn.indexOf(d), 1);
    drawn.push({ place: at.map((d) => d.place).join(' + '), text: split.text, tag: SPLIT.whole });
  }
  const inside = (n, outer) => outer && n.getSourceFile() === outer.getSourceFile() && n.getStart() >= outer.getStart() && n.end <= outer.end;
  const jsx = [];
  for (const rel of parts) {
    walk(q.parse(rel), (n) => {
      if (!isJsx(n)) return true;
      const inSection = [...sections.values()].some((s) => inside(n, s.returned));
      if (!places.some((p) => inside(n, p.root)) && !inSection) jsx.push(`${keyOf(n) || '(module)'}: ${norm(n.getText())}`);
      return false;
    });
  }
  jsx.sort();
  const functions = {};
  const duplicates = [];
  const placeNames = new Set(places.map((p) => p.name));
  for (const [key, list] of keys) {
    if (list.length > 1) duplicates.push(`${key} (${list.length} times)`);
    if (placeNames.has(key) || sections.has(key.split('/')[0])) continue;
    functions[key] = functionText(list[0].node);
  }
  const body = functionNode(component.node).body;
  const statements = body.statements.slice(0, -1).map((s) => norm(s.getText()));
  // Each place's statements before its return, as nodes.
  const placeStatements = places.map((p) => ({ place: p.name, list: p.fn.body && ts.isBlock(p.fn.body) ? p.fn.body.statements.slice(0, -1) : [] }));
  const styles = {};
  const styleProblems = [];
  let sheets = 0;
  const strings = [];
  const stringNodes = [];
  let wipeTakers = 0;
  for (const rel of parts) {
    walk(q.parse(rel), (n) => {
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n))) return false;
      if (ts.isCallExpression(n) && n.expression.getText() === 'StyleSheet.create' && n.arguments[0] && ts.isObjectLiteralExpression(n.arguments[0])) {
        sheets += 1;
        const sheet = ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name) ? n.parent.name.text : '(no name)';
        for (const p of n.arguments[0].properties) {
          const read = styleAsBefore(q, rel, sheet, p.name.getText(), p.initializer ?? p, list, scale);
          styles[p.name.getText()] = norm(read.text);
          strings.push(...read.weights);
          styleProblems.push(...read.problems);
        }
      }
      // A string that is a type (the screen's route name in a props type) is not written on screen.
      if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !ts.isLiteralTypeNode(n.parent)) {
        strings.push(n.text);
        stringNodes.push(n);
      }
      if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
        const key = n.propertyName ? n.propertyName.getText() : n.name.getText();
        const decl = n.parent.parent;
        if (key === 'wipe' && ts.isVariableDeclaration(decl) && decl.initializer && decl.initializer.getText() === 'useWallet()') wipeTakers += 1;
      }
      return true;
    });
  }
  strings.sort();
  return { parts, scroll, places, scrollChildren, drawn, components, sections, sectionUses, jsx, functions, duplicates, statements, placeStatements, styles, styleProblems, sheets, strings, stringNodes, wipeTakers, split };
}

/** What the fixture holds: the reading of the screen before the move. */
function recordOf(r) {
  return { scroll: r.scrollChildren, jsx: r.jsx, functions: r.functions, statements: r.statements, styles: r.styles, strings: r.strings, wipeTakers: r.wipeTakers };
}

// ---------------------------------------------------------------------------
// Where each section's props come from
// ---------------------------------------------------------------------------

/** A node's code without its comments, each run of white space read as one space. */
function codeOf(node) {
  const sf = node.getSourceFile();
  const out = [];
  const visit = (n) => {
    const kids = n.getChildren(sf);
    if (kids.length > 0) {
      for (const k of kids) visit(k);
      return;
    }
    const start = n.getStart(sf);
    if (out.length > 0 && start > n.pos) out.push(' ');
    out.push(sf.text.slice(start, n.end));
  };
  visit(node);
  return norm(out.join(''));
}

/**
 * The names a declaration binds, each read as the expression it comes from:
 * `const x = e` gives x as e, `const { a, b: c } = e` gives a as e.a and c as
 * e.b, `const [v, setV] = e` gives v as e[0] and setV as e[1]. `node` is what
 * the name's own references are read in.
 */
function bindNames(nameNode, from, node, out) {
  if (ts.isIdentifier(nameNode)) {
    out.set(nameNode.text, { source: from, node });
  } else if (ts.isObjectBindingPattern(nameNode)) {
    for (const el of nameNode.elements) bindNames(el.name, `${from}.${el.dotDotDotToken ? '...' : (el.propertyName ?? el.name).getText()}`, node, out);
  } else if (ts.isArrayBindingPattern(nameNode)) {
    nameNode.elements.forEach((el, i) => {
      if (ts.isBindingElement(el)) bindNames(el.name, `${from}[${i}]`, node, out);
    });
  }
}

/** The names a place's component declares: its props (read as props.<name>) and the declarations at the top of its body. */
function placeBindings(fn) {
  const out = new Map();
  for (const p of fn.parameters) bindNames(p.name, 'props', null, out);
  if (fn.body && ts.isBlock(fn.body)) {
    for (const st of fn.body.statements) {
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) if (d.initializer) bindNames(d.name, codeOf(d.initializer), d.initializer, out);
      } else if (ts.isFunctionDeclaration(st) && st.name) {
        out.set(st.name.text, { source: codeOf(st), node: st });
      }
    }
  }
  return out;
}

/** The names a file declares at its top, other than the function `except`: each import (read as the file it resolves to, or the package, and the name it imports) and each declaration. */
function fileBindings(q, rel, except) {
  const out = new Map();
  for (const i of q.imports(rel)) if (!i.typeOnly) out.set(i.local, { source: `import ${q.resolveModule(rel, i.module) ?? i.module}#${i.imported}`, node: null });
  for (const st of q.parse(rel).statements) {
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) if (d.initializer) bindNames(d.name, `module ${codeOf(d.initializer)}`, d.initializer, out);
    } else if (ts.isFunctionDeclaration(st) && st.name && st !== except) {
      out.set(st.name.text, { source: `module ${codeOf(st).replace(/^export (default )?/, '')}`, node: st });
    }
  }
  return out;
}

/** The names a piece of code reads as values (not property names, names it declares, or names in types). */
function namesRead(node) {
  const out = new Set();
  const visit = (n) => {
    if (ts.isTypeNode(n)) return;
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      const notRead = (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n) ||
        (ts.isBindingElement(p) && p.propertyName === n) || (ts.isJsxAttribute(p) && p.name === n) ||
        ((ts.isParameter(p) || ts.isVariableDeclaration(p) || ts.isBindingElement(p) || ts.isFunctionDeclaration(p)) && p.name === n);
      if (!notRead) out.add(n.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

/**
 * Where the value handed as one prop comes from, in the place that draws the
 * component: the expression handed, then every name it reads, and every name
 * those read in turn, each with what it is declared as in the place's
 * component or at the top of the place's file (an import as the file it
 * resolves to and the name it imports). Names declared nowhere there (globals)
 * are left out. Sorted lines.
 */
function sourcesOf(q, place, expression) {
  const locals = placeBindings(place.fn);
  const files = fileBindings(q, place.rel, place.fn);
  const lines = new Set([`handed ${codeOf(expression)}`]);
  const seen = new Set();
  const queue = [...namesRead(expression)];
  while (queue.length > 0) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    const b = locals.get(name) ?? files.get(name);
    if (!b) continue;
    lines.add(`${name} = ${b.source}`);
    if (b.node) queue.push(...namesRead(b.node));
  }
  return [...lines].sort();
}

/** The props each component of the app drawn by a place is handed, with their sources: { name: { prop: lines } }, or a problem for each component that cannot be read. */
function componentProps(q, r) {
  const out = {};
  const problems = [];
  for (const c of r.components) {
    const opening = ts.isJsxSelfClosingElement(c.element) ? c.element : c.element.openingElement;
    const props = {};
    for (const a of opening.attributes.properties) {
      if (!ts.isJsxAttribute(a)) {
        problems.push(`${c.tag} is handed a spread`);
        continue;
      }
      const e = a.initializer && ts.isJsxExpression(a.initializer) ? a.initializer.expression : a.initializer;
      props[a.name.getText()] = e ? sourcesOf(q, c.place, e) : ['handed true'];
    }
    if (c.tag in out) problems.push(`${c.tag} is drawn more than once`);
    else out[c.tag] = props;
  }
  return { props: out, problems };
}

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

function listDiff(name, a, b) {
  const count = (list) => list.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map());
  const ca = count(a);
  const cb = count(b);
  const out = [];
  for (const [x, n] of ca) if ((cb.get(x) ?? 0) < n) out.push(`${name} missing: ${x.slice(0, 160)}`);
  for (const [x, n] of cb) if ((ca.get(x) ?? 0) < n) out.push(`${name} new: ${x.slice(0, 160)}`);
  return out;
}

/** A statement `const { a, b: c } = e;` as { init: e, names: ['a', 'b: c'] }, or null for any other statement. */
function destructuringOf(st) {
  if (!ts.isVariableStatement(st) || st.declarationList.declarations.length !== 1) return null;
  const d = st.declarationList.declarations[0];
  if (!ts.isObjectBindingPattern(d.name) || !d.initializer) return null;
  return { init: norm(d.initializer.getText()), names: d.name.elements.map((el) => norm(el.getText())) };
}
/** A statement's key in COPIES, from its text: the first name it binds, or the text itself when it binds none. */
function statementKey(text) {
  return /^(?:const|let) (?:\[ ?|\{ ?)?([A-Za-z_$][\w$]*)/.exec(text)?.[1] ?? text;
}
/**
 * The record's statements, each { text, node }: the node is the statement
 * parsed alone, or null where the record's text (white space read as one
 * space, so a line comment runs to its end) does not parse back as itself.
 */
function recordedStatements(before) {
  return before.statements.map((text) => {
    const sf = ts.createSourceFile('record.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const node = sf.statements.length === 1 && norm(sf.statements[0].getText()) === text ? sf.statements[0] : null;
    return { text, node };
  });
}
/**
 * Rule 3': how each statement of each place stands to the route component's
 * statements before. Each place statement is a copy of one, a narrowing of a
 * destructuring, a listed change, or a listed new statement, and keeps the
 * order from before; each statement from before stands in some place (a
 * destructuring by its names); copies in more than one place are listed in
 * COPIES; and the listed new, changed and FOCUS statements each stand in
 * their place once. Also returns, for rule 5, the statements whose strings
 * are not counted again: { problems, notCounted }.
 */
function statementUses(r, before) {
  const problems = [];
  const notCounted = [];
  const recorded = recordedStatements(before);
  const destructured = recorded.map((x) => (x.node ? destructuringOf(x.node) : null));
  const uses = new Map();
  for (const { place, list } of r.placeStatements) {
    let last = -1;
    for (const st of list) {
      const text = norm(st.getText());
      const code = codeOf(st);
      const changed = CHANGED_STATEMENTS.find(([pl, , now]) => pl === place && now === code);
      let at = before.statements.indexOf(changed ? null : text);
      if (changed) at = recorded.findIndex((x) => x.node !== null && codeOf(x.node) === changed[1]);
      let kind = 'copy';
      let names = [];
      if (at < 0) {
        const d = destructuringOf(st);
        const k = d ? destructured.findIndex((b) => b && b.init === d.init && d.names.every((n) => b.names.includes(n))) : -1;
        if (k >= 0) {
          at = k;
          kind = 'narrowing';
          names = d.names;
        }
      }
      if (at < 0) {
        if (!NEW_STATEMENTS.some(([pl, c]) => pl === place && c === code)) problems.push(`${place}: a statement that is not from before: ${text.slice(0, 160)}`);
        notCounted.push(st);
        continue;
      }
      if (at < last) problems.push(`${place}: a statement out of its order from before: ${text.slice(0, 100)}`);
      last = Math.max(last, at);
      if (!uses.has(at)) uses.set(at, []);
      uses.get(at).push({ place, kind, names, st });
    }
  }
  recorded.forEach((x, i) => {
    const u = uses.get(i) ?? [];
    const copies = u.filter((y) => y.kind === 'copy');
    // Each further copy's strings are held by its exact text; rule 5 counts the first.
    notCounted.push(...copies.slice(1).map((y) => y.st), ...u.filter((y) => y.kind === 'narrowing').map((y) => y.st));
    if (copies.length === 0) {
      const d = destructured[i];
      if (!d) {
        problems.push(`a statement from before stands in no place: ${x.text.slice(0, 160)}`);
      } else {
        const taken = new Set(u.flatMap((y) => y.names));
        const left = d.names.filter((n) => !taken.has(n) && !(NAMES_LEFT[d.init] ?? {})[n]);
        if (left.length > 0) problems.push(`names bound before by ${x.text.slice(0, 60)} are taken in no place: ${left.join(', ')}`);
      }
    }
    const places = copies.map((y) => y.place).sort();
    const key = statementKey(x.text);
    if (places.length > 1 && !same(places, [...(copiesOf(key) ?? [])].sort())) problems.push(`${key.slice(0, 80)} stands in ${places.join(', ')}; COPIES lists ${(copiesOf(key) ?? ['no copy']).join(', ')}`);
  });
  const countIn = (place, code) => (r.placeStatements.find((x) => x.place === place)?.list ?? []).filter((st) => codeOf(st) === code).length;
  for (const [place, code] of NEW_STATEMENTS) if (countIn(place, code) !== 1) problems.push(`${place}: the new statement ${code.slice(0, 100)} stands there ${countIn(place, code)} times, not once`);
  for (const [place, , now] of CHANGED_STATEMENTS) if (countIn(place, now) !== 1) problems.push(`${place}: the changed statement ${now.slice(0, 100)} stands there ${countIn(place, now)} times, not once`);
  for (const [place, code] of FOCUS) if (countIn(place, code) !== 1) problems.push(`${place}: the read ${code.slice(0, 100)} stands there ${countIn(place, code)} times, not once`);
  return { problems, notCounted };
}
const statementProblems = (r, before) => statementUses(r, before).problems;

/** The rules problemsOf answers, in the order the suite reports them. */
const RULE_KEYS = ['index', 'drawn', 'jsx', 'functions', 'statements', 'styles', 'strings', 'wipe', 'sections', 'props', 'places', 'couplings', 'moves'];

/** Problems with each rule, by rule (RULE_KEYS). `sectionsBefore` is the record of the components the places draw and the sources of their props. */
function problemsOf(q, before, list = TYPE_SCALE_LIST, scale = SCALE, moves = STRING_TABLE_MOVES, record = WALLET_WORDS_RECORD, language = LANGUAGE, sectionsBefore = SECTIONS_BEFORE, promptMoves = DEVICE_PROMPT_MOVES, textChanges = TEXT_CHANGES) {
  let r;
  let moved;
  let prompted;
  let texted;
  try {
    texted = textChangesWrittenBack(q, textChanges);
    moved = movesWrittenBack(texted.q, before, moves, record, language);
    prompted = promptMovesWrittenBack(moved.q, before, promptMoves, language);
    r = readTree(prompted.q, before, list, scale);
  } catch (e) {
    const all = `the tree could not be read: ${e && e.message}`;
    return Object.fromEntries(RULE_KEYS.map((k) => [k, [all]]));
  }
  const p = Object.fromEntries(RULE_KEYS.map((k) => [k, []]));
  p.moves.push(...moved.problems, ...prompted.problems);
  p.drawn.push(...texted.problems);
  if (r.split.problem) p.drawn.push(r.split.problem);
  // 1. The index: its rows in two blocks, then the line under the sections from before.
  const indexPlace = r.places[0];
  if (codeOf(indexPlace.root.openingElement) !== ROOTS[COMPONENT]) p.index.push(`the index's scroll is opened as ${codeOf(indexPlace.root.openingElement)}, not as ROOTS says`);
  const indexKids = elementChildren(indexPlace.root) ?? [];
  if (indexKids.length !== INDEX_ROWS.length + 1) p.index.push(`the index draws ${indexKids.length} children, not ${INDEX_ROWS.length} blocks of rows and the line under them`);
  INDEX_ROWS.forEach((rows, b) => {
    const block = indexKids[b];
    if (!block || !ts.isJsxElement(block) || block.openingElement.getText() !== '<View style={styles.section}>') {
      p.index.push(`block ${b + 1} of the index is not a <View style={styles.section}>`);
      return;
    }
    const rowElements = elementChildren(block);
    if (rowElements.length !== rows.length) p.index.push(`block ${b + 1} of the index draws ${rowElements.length} children, not ${rows.length} rows`);
    rows.forEach(([id, route, value, danger], i) => {
      const want = `<ListRow title={t('${id}')}${value ? ` value={${value}}` : ''}${danger ? ' danger' : ''} onPress={() => navigation.navigate('${route}')} />`;
      const got = rowElements[i] ? codeOf(rowElements[i]) : '(nothing)';
      if (got !== want) p.index.push(`row ${i + 1} of block ${b + 1} of the index is ${got.slice(0, 160)}, not ${want}`);
    });
  });
  const foot = indexKids.at(-1);
  if (!foot || norm(foot.getText()) !== before.scroll[INDEX_FOOT - 1]) p.index.push(`the index's last child is not the line under the sections from before (child ${INDEX_FOOT} of the scroll before)`);
  // 1, continued. Each sub-screen: the route its row opens, its scroll, and exactly its children in order.
  const subRoutes = r.places.slice(1).map((pl) => pl.route);
  if (!same(subRoutes, GROUPS.map(([route]) => route))) p.index.push(`the sub-screens are [${subRoutes.join(', ')}], not [${GROUPS.map(([route]) => route).join(', ')}]`);
  for (const [route, component, children] of GROUPS) {
    const place = r.places.find((pl) => pl.route === route);
    if (!place) {
      p.index.push(`no sub-screen is the route ${route}`);
      continue;
    }
    if (place.name !== component) p.index.push(`the route ${route} draws ${place.name}, not ${component}`);
    if (codeOf(place.root.openingElement) !== ROOTS[component]) p.index.push(`${component}'s scroll is opened as ${codeOf(place.root.openingElement).slice(0, 160)}, not as ROOTS says`);
    // A JSX comment (the mandate's place) is not a child that draws anything.
    const kids = (elementChildren(place.root) ?? []).filter((c) => !(ts.isJsxExpression(c) && !c.expression));
    const want = children.map((c) => (typeof c === 'string' ? c : c.code));
    const got = kids.map((c) => {
      const opening = ts.isJsxSelfClosingElement(c) ? c : ts.isJsxElement(c) ? c.openingElement : null;
      const tag = opening ? opening.tagName.getText() : null;
      // A component is named by its tag; anything else (the anchor marker) by its code.
      return tag && /^[A-Z]/.test(tag) && tag !== 'View' ? tag : codeOf(c);
    });
    if (!same(got, want)) p.index.push(`${component} draws [${got.map((x) => x.slice(0, 60)).join(', ')}], not [${want.map((x) => x.slice(0, 60)).join(', ')}]`);
  }
  // 1'. Every child of the scroll from before is drawn exactly once by the places together, whichever place draws it.
  const placesOf = (text) => r.drawn.filter((d) => d.text === text).map((d) => d.place);
  for (const text of new Set(before.scroll)) {
    const want = before.scroll.filter((x) => x === text).length;
    const at = placesOf(text);
    const title = /sectionTitle[^>]*>(?:<T>)?([^<{]+)/.exec(text)?.[1].trim();
    const label = `child ${before.scroll.indexOf(text) + 1} of the scroll before (${title ? `"${title}"` : text.slice(0, 60)})`;
    if (at.length !== want) p.drawn.push(`${at.length === 0 ? 'no place draws' : `${at.length} draws of`} ${label}${at.length > 0 ? ` (in ${at.join(', ')})` : ''}, not ${want}`);
  }
  // 2. Every other element.
  p.jsx.push(...listDiff('element', before.jsx, r.jsx));
  // 3. Functions and handlers. The route component's handlers from before stand in the places now: each is found in
  // at least one place, with its text from before (or as CHANGED_STATEMENTS changes it), and in more than one only
  // where COPIES lists it.
  const placeNames = new Set(r.places.map((pl) => pl.name));
  const placeOf = (key) => {
    const [head, ...rest] = key.split('/');
    return placeNames.has(head) && rest.length > 0 ? { place: head, rest: rest.join('/') } : null;
  };
  const functionChange = (place, rest) => {
    const c = CHANGED_STATEMENTS.find(([pl, was]) => pl === place && was.startsWith(`const ${rest} = `));
    return c ? { was: norm(c[1].replace(/^const /, '').replace(/;$/, '')), now: norm(c[2].replace(/^const /, '').replace(/;$/, '')) } : null;
  };
  for (const [key, text] of Object.entries(before.functions)) {
    if (!key.startsWith(`${COMPONENT}/`)) {
      if (!(key in r.functions)) p.functions.push(`${key} is gone`);
      else if (r.functions[key] !== text) p.functions.push(`${key} changed`);
      continue;
    }
    const rest = key.slice(COMPONENT.length + 1);
    const found = Object.keys(r.functions).filter((k) => placeOf(k)?.rest === rest);
    if (found.length === 0) p.functions.push(`${key} is gone (no place defines ${rest})`);
    for (const k of found) {
      const change = functionChange(placeOf(k).place, rest);
      const ok = r.functions[k] === text || (change !== null && change.was === text && r.functions[k] === change.now);
      if (!ok) p.functions.push(`${k} changed (it is ${key} from before)`);
    }
    const places = found.map((k) => placeOf(k).place).sort();
    if (places.length > 1 && !same(places, [...(copiesOf(rest) ?? [])].sort())) p.functions.push(`${rest} is defined in ${places.join(', ')}; COPIES lists ${(copiesOf(rest) ?? ['no copy']).join(', ')}`);
  }
  for (const key of Object.keys(r.functions)) {
    const at = placeOf(key);
    if (at ? !(`${COMPONENT}/${at.rest}` in before.functions) : !(key in before.functions)) p.functions.push(`${key} is new and is not a section component drawn in a place`);
  }
  p.functions.push(...r.duplicates.map((d) => `defined more than once: ${d}`));
  // 3'. The places' statements are the route component's statements from before (see the rule at the top).
  p.statements.push(...statementProblems(r, before));
  // 4. Styles.
  if (r.sheets !== 1) p.styles.push(`${r.sheets} StyleSheet.create calls in the parts (one expected)`);
  p.styles.push(...r.styleProblems);
  for (const [name, text] of Object.entries(before.styles)) {
    if (!(name in r.styles)) p.styles.push(`style ${name} is gone`);
    else if (r.styles[name] !== text) p.styles.push(`style ${name} changed: ${r.styles[name]}`);
  }
  for (const name of Object.keys(r.styles)) if (!(name in before.styles)) p.styles.push(`style ${name} is new`);
  // 5. Strings, each as often as before. What rules 1 and 3' hold by its exact text is not counted again: the
  // index's rows, each place's scroll tag, the anchor markers, and the statements statementUses names.
  const notCounted = [
    ...(elementChildren(r.places[0].root) ?? []).slice(0, -1),
    // The scroll before is counted once, in the first place that opens its scroll as it did.
    ...r.places.filter((pl) => pl !== r.places.find((x) => ROOTS[x.name] === SCROLL_BEFORE)).map((pl) => pl.root.openingElement),
    ...r.places.flatMap((pl) => (elementChildren(pl.root) ?? []).filter((c) => GROUPS.some(([, , kids]) => kids.some((k) => typeof k !== 'string' && k.code === codeOf(c))))),
    ...statementUses(r, before).notCounted,
  ];
  const within = (n) => notCounted.some((o) => n.getSourceFile() === o.getSourceFile() && n.getStart() >= o.getStart() && n.end <= o.end);
  const counted = [...r.strings];
  for (const n of r.stringNodes) {
    if (!within(n)) continue;
    const i = counted.indexOf(n.text);
    if (i >= 0) counted.splice(i, 1);
  }
  p.strings.push(...listDiff('string', before.strings, counted));
  // 6. The wipe.
  if (r.wipeTakers !== before.wipeTakers || r.wipeTakers !== 1) p.wipe.push(`the wallet's wipe is taken ${r.wipeTakers} times in the parts (before: ${before.wipeTakers})`);
  // 7. Sections: each component the places drew before is drawn by exactly one element in all of the parts, a plain
  // child of one place; each new section component also takes what it is handed as x={x} and only draws.
  const recorded = Object.keys(sectionsBefore.components);
  for (const name of recorded) {
    const uses = r.components.filter((c) => c.tag === name);
    const everywhere = r.parts.reduce((n, rel) => n + q.jsxElements(rel, name).length, 0);
    if (uses.length !== 1) p.sections.push(`${name} is drawn by ${uses.length} places' children${uses.length > 0 ? ` (${uses.map((u) => u.place.name).join(', ')})` : ''}, not by one`);
    if (everywhere !== uses.length) p.sections.push(`${name} has ${everywhere} elements in the parts, ${everywhere - uses.length} of them not a plain child of a place (under a condition, or inside another element)`);
  }
  for (const [name, s] of r.sections) {
    if (!recorded.includes(name)) continue;
    const fn = functionNode(s.def.node);
    const params = fn.parameters;
    let propNames = [];
    if (params.length === 1 && ts.isObjectBindingPattern(params[0].name)) {
      for (const el of params[0].name.elements) {
        if (el.propertyName || el.initializer || el.dotDotDotToken) p.sections.push(`${name}: the prop ${el.getText()} is renamed, defaulted or spread`);
        propNames.push(el.name.getText());
      }
    } else if (params.length !== 0) {
      p.sections.push(`${name} does not take its props as one destructured object`);
    }
    const opening = ts.isJsxSelfClosingElement(s.element) ? s.element : s.element.openingElement;
    const attrs = [];
    for (const a of opening.attributes.properties) {
      if (!ts.isJsxAttribute(a)) {
        p.sections.push(`${name} is handed a spread`);
        continue;
      }
      const value = a.initializer && ts.isJsxExpression(a.initializer) && a.initializer.expression ? a.initializer.expression.getText() : null;
      if (value !== a.name.getText()) p.sections.push(`${name} is handed ${a.getText()} (only x={x} is a move)`);
      attrs.push(a.name.getText());
    }
    if (!same([...attrs].sort(), [...propNames].sort())) p.sections.push(`${name} takes [${propNames.join(', ')}] and is handed [${attrs.join(', ')}]`);
    if (ts.isJsxElement(s.element)) p.sections.push(`${name} is drawn with children`);
    const statements = fn.body && ts.isBlock(fn.body) ? fn.body.statements.slice(0, -1) : [];
    for (const st of statements) if (!SECTION_PREAMBLE.test(norm(st.getText()))) p.sections.push(`${name} does more before its return: ${norm(st.getText()).slice(0, 100)}`);
    if (!s.returned) p.sections.push(`${name} returns nothing at the end of its body`);
  }
  // 7'. Props: each component is handed the props it was handed, each from the sources it came from, in its place.
  // The props are read in the tree the places were read from, so a constant written back is found with its import.
  const handed = componentProps(moved.q, r);
  p.props.push(...handed.problems);
  for (const [name, props] of Object.entries(sectionsBefore.components)) {
    const now = handed.props[name];
    if (!now) {
      p.props.push(`${name} is drawn by no place, so its props cannot be read`);
      continue;
    }
    for (const prop of Object.keys(props)) if (!(prop in now)) p.props.push(`${name} is no longer handed ${prop}`);
    for (const prop of Object.keys(now)) if (!(prop in props)) p.props.push(`${name} is handed ${prop}, which it was not handed before`);
    for (const [prop, lines] of Object.entries(props)) {
      if (!(prop in now) || same(now[prop], lines)) continue;
      const diff = listDiff('source', lines, now[prop]);
      p.props.push(`${name}.${prop} comes from other sources: ${diff.slice(0, 3).join('; ')}`);
    }
  }
  // 7''. Places: every sub-screen that draws sections can be opened from the route.
  for (const route of subScreensReached(q, SCREEN).unreached) p.places.push(`the sub-screen ${route} cannot be opened from ${SCREEN} (no navigate or push call names its route in a place that can be opened)`);
  // 8. Couplings: each reader's state is declared once by the component of the place that draws the reader.
  const declares = (fn, name) => {
    let found = 0;
    walk(fn, (n) => {
      if (ts.isVariableDeclaration(n)) {
        const names = ts.isIdentifier(n.name) ? [n.name.text] : [];
        if (ts.isArrayBindingPattern(n.name) || ts.isObjectBindingPattern(n.name)) {
          for (const el of n.name.elements) if (ts.isBindingElement(el) && ts.isIdentifier(el.name)) names.push(el.name.text);
        }
        if (names.includes(name)) found += 1;
      }
      return true;
    });
    return found;
  };
  for (const [state, readers] of COUPLINGS) {
    for (const reader of readers) {
      const s = r.sections.get(reader);
      if (!s) {
        p.couplings.push(`${reader} is not a section drawn by a place`);
        continue;
      }
      const n = declares(s.place.fn, state);
      if (n !== 1) p.couplings.push(`${state} is declared ${n} times in ${s.place.name}, which draws ${reader} (once expected: the state stays the place's own)`);
      const opening = ts.isJsxSelfClosingElement(s.element) ? s.element : s.element.openingElement;
      const handed = opening.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText() === state && a.initializer && a.initializer.expression && a.initializer.expression.getText() === state);
      if (!handed) p.couplings.push(`${reader} is not handed ${state}`);
      let uses = 0;
      walk(s.returned ?? functionNode(s.def.node), (n) => {
        if (ts.isIdentifier(n) && n.text === state) uses += 1;
        return true;
      });
      if (uses === 0) p.couplings.push(`${reader} does not read ${state}`);
    }
  }
  return p;
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

const recordAt = process.argv.indexOf('--record');
if (recordAt >= 0) {
  const appFolder = resolve(process.argv[recordAt + 1] ?? '');
  const q = createSourceQuery({ root: appFolder });
  const r = readTree(q, null);
  if (r.sections.size !== 0) throw new Error('recording: the tree already has section components');
  writeFileSync(FIXTURE_FILE, `${JSON.stringify(recordOf(r), null, 1)}\n`);
  console.log(`recorded ${FIXTURE_FILE}: ${r.scrollChildren.length} children of the scroll, ${r.jsx.length} other elements, ${Object.keys(r.functions).length} functions, ${Object.keys(r.styles).length} styles, ${r.strings.length} strings`);
  process.exit(0);
}

const before = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8'));

// The record of the components the screen draws and where their props come from (rule 7'), taken from the tree of
// one scroll before Settings has sub-screens, with
//   node scripts/check-settings-split.mjs --record-sections <the app folder of that tree>
// which refuses a tree whose Settings already has a sub-screen.
const sectionsAt = process.argv.indexOf('--record-sections');
if (sectionsAt >= 0) {
  const q = createSourceQuery({ root: resolve(process.argv[sectionsAt + 1] ?? '') });
  if (subScreens(q, SCREEN).length !== 0) throw new Error('recording: Settings already has sub-screens');
  const handed = componentProps(q, readTree(q, before));
  if (handed.problems.length > 0) throw new Error(`recording: ${handed.problems.join('; ')}`);
  writeFileSync(SECTIONS_FILE, `${JSON.stringify({ components: handed.props }, null, 1)}\n`);
  console.log(`recorded ${SECTIONS_FILE}: ${Object.keys(handed.props).length} components, ${Object.values(handed.props).reduce((n, x) => n + Object.keys(x).length, 0)} props`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

const RULES = {
  index: 'the index draws the rows of INDEX_ROWS in two blocks, each opening its route, then the line under the sections; each sub-screen of GROUPS is the route its row opens, with the scroll ROOTS lists, and draws exactly the children GROUPS lists, in order',
  drawn: 'every child of the scroll from before is drawn exactly once by the places together (the route\'s scroll and each sub-screen), each new section\'s JSX read where its element is',
  jsx: 'every other JSX element exists once, in the function of the same name, with the same attributes and children',
  functions: 'every function and handler from before exists once with its text from before; nothing new but the section components',
  statements: 'the route component\'s statements before its return are the ones from before, in the same order',
  styles: 'one stylesheet; every style from before exists once with the same properties (a step of the type scale read as the size or weight the type-scale list records before it, a moved size only where the list records the move with a row), and no style is new',
  strings: 'every string written in the screen is still written, as often as before (import paths aside)',
  wipe: 'the wallet\'s wipe is taken from useWallet() once in the screen\'s parts, as before',
  sections: 'each component the scroll drew before is drawn by exactly one element in all of the parts, a plain child of one place (never under a condition); each new section is handed each value it reads as x={x} and does nothing before its return but read the theme and the string accessor',
  props: 'each component is handed the props it was handed before, each from the sources it came from (fixtures/settings-sections-before.json), in the place that draws it',
  places: 'every sub-screen of Settings can be opened from it (a navigate or push call names its route in a place that can be opened)',
  couplings: 'the shared state stays the own state of the place that draws each section that reads it, and is handed to it (COUPLINGS)',
  moves: 'each place listed in STRING_TABLE_MOVES is found once, its text before is in the record, and the entry it asks for shows what the removed constant showed in English and in Spanish; each device prompt listed in DEVICE_PROMPT_MOVES is found once, its text before is in the record, and the entry it asks for has the prompt\'s English before and a Spanish draft',
};

console.log('check-settings-split: the screen after the split against the record from before');
const now = problemsOf(appSource, before);
for (const [rule, name] of Object.entries(RULES)) check(name, now[rule].length === 0, now[rule].slice(0, 6).join('; '));
const r = readTree(appSource, before);
check('the split happened: the scroll draws section components from files of their own', r.sections.size >= 20 &&
  [...r.sections.values()].every((s) => s.def.rel.startsWith('src/screens/settings/')), `${r.sections.size} sections`);
check('the record is the screen before the move: one scroll of 30 children, one wipe taker', before.scroll.length === 30 && before.wipeTakers === 1, `${before.scroll.length} children`);

console.log('check-settings-split: planted mutants');
const parts = (t) => screenParts(t, SCREEN);
const sectionFn = (t, name) => functionIn(t, parts(t), name).node;
const returned = (t, name) => returnedExpression(sectionFn(t, name));
/** The element of a component drawn as a child of a place (the index or a sub-screen), or null. */
const placeElement = (t, tag) => {
  for (const pl of readTree(t, before).places) {
    for (const c of pl.root.children) {
      const opening = ts.isJsxSelfClosingElement(c) ? c : ts.isJsxElement(c) ? c.openingElement : null;
      if (opening && opening.tagName.getText() === tag) return c;
    }
  }
  return null;
};
const caughtBy = (rule) => (t) => problemsOf(t, before)[rule].length > 0;
const firstChildElement = (e) => (ts.isJsxElement(e) ? e.children.filter((c) => isJsx(c)) : []);
const MUTANTS = [
  ['an element dropped from a section (Backup\'s first element)', 'drawn', [{ node: (t) => firstChildElement(returned(t, 'BackupSection'))[0], to: removed, what: "Backup's first element" }]],
  ['an element dropped from a row (EndpointRow)', 'jsx', [{
    node: (t) => {
      const e = returnedExpression(sectionFn(t, 'EndpointRow'));
      return firstChildElement(e)[0];
    },
    to: removed, what: "EndpointRow's first element",
  }]],
  ['two sections swapped between sub-screens (Prices and Network endpoints)', 'index', [
    { node: (t) => placeElement(t, 'PricesSection'), to: (_old, _n) => '<NetworkEndpointsSection onSectionLayout={onSectionLayout} endpoints={endpoints} accounts={accounts} reloadEndpoints={reloadEndpoints} />', what: 'the Prices element' },
    { node: (t) => placeElement(t, 'NetworkEndpointsSection'), to: '<PricesSection showFiat={showFiat} setShowFiat={setShowFiat} priceConfig={priceConfig} reloadPriceConfig={reloadPriceConfig} />', what: 'the Network endpoints element' },
  ]],
  ['an attribute changed (the wipe button no longer drawn as destructive)', 'drawn', [{
    node: (t) => {
      let found = null;
      walk(returned(t, 'DangerZoneSection'), (n) => {
        if (!found && ts.isJsxAttribute(n) && n.name.getText() === 'variant') found = n.initializer;
        return !found;
      });
      return found;
    },
    to: '"primary"', what: 'the variant of the Danger zone button',
  }]],
  ['a style value changed', 'styles', [{
    node: (t) => {
      let found = null;
      for (const rel of parts(t)) {
        walk(t.parse(rel), (n) => {
          if (!found && ts.isCallExpression(n) && n.expression.getText() === 'StyleSheet.create') found = n.arguments[0].properties[0].initializer.properties[0].initializer;
          return !found;
        });
      }
      return found;
    },
    to: (old) => (old === '1' ? '2' : `${old} + 1`), what: 'the first value of the first style',
  }]],
  ['a section drawn under a condition it was not under (Prices)', 'index', [{ node: (t) => placeElement(t, 'PricesSection'), to: (old) => `{showFiat ? ${old} : null}`, what: 'the Prices element' }]],
  ['a section drawn twice', 'index', [{ node: (t) => placeElement(t, 'SwapsSection'), to: (old) => `${old}\n      ${old}`, what: 'the Swaps element' }]],
  ['a handler\'s body changed (the wipe step without its wipe)', 'functions', [{
    node: (t) => {
      const fn = functionIn(t, parts(t), 'wipeNow').node;
      return fn.body.statements[0];
    },
    to: removed, what: 'the first statement of wipeNow',
  }]],
  ['a second taker of the wipe (in a section)', 'wipe', [{ node: (t) => sectionFn(t, 'AppsSection').body.statements[0], to: (old) => `const { wipe } = useWallet();\n  void wipe;\n  ${old}`, what: 'the first statement of AppsSection' }]],
  ['a string changed (the Danger zone)', 'strings', [{
    node: (t) => {
      let found = null;
      walk(returned(t, 'DangerZoneSection'), (n) => {
        if (!found && (ts.isStringLiteral(n))) found = n;
        return !found;
      });
      return found;
    },
    to: (old) => `${old.slice(0, -1)} again${old.slice(-1)}`, what: 'the first string of the Danger zone section',
  }]],
  ['a section that does more before its return', 'sections', [{ node: (t) => sectionFn(t, 'MultisigSection').body.statements[0], to: (old) => `const extra = 1;\n  ${old}`, what: 'the first statement of MultisigSection' }]],
  ['a section handed a value under another name', 'sections', [{
    node: (t) => placeElement(t, 'ReadinessSection').attributes.properties[0].initializer,
    to: '{protectionView}', what: "Readiness's phraseState",
  }]],
];
for (const [name, rule, edits] of MUTANTS) check(`mutant caught (${rule}): ${name}`, ...mutantCaught(appSource, edits, caughtBy(rule)));

// The rules over places (drawn, sections, props): each mutant must make the named rule report the problem the
// pattern describes. They are the mutations the scroll's wiring rule caught that an index of sub-screens must
// still catch, and the props handed from another source, which no rule caught by name before.
const ROUTE_FILE = 'src/screens/SettingsScreen.tsx';
const SUB = (component) => `src/screens/settings/${component}.tsx`;
const element = (t, tag) => placeElement(t, tag);
const attribute = (t, tag, name) => {
  const e = element(t, tag);
  const opening = e && (ts.isJsxSelfClosingElement(e) ? e : e.openingElement);
  return opening ? opening.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === name) ?? null : null;
};
const PLACE_MUTANTS = [
  ['a section dropped (Swaps)', 'drawn', /no place draws child 27 of the scroll before \("Swaps"\), not 1/,
    [{ node: (t) => element(t, 'SwapsSection'), to: removed, what: 'the Swaps element' }]],
  ['…the same, seen by the sections rule', 'sections', /SwapsSection is drawn by 0 places' children, not by one/,
    [{ node: (t) => element(t, 'SwapsSection'), to: removed, what: 'the Swaps element' }]],
  ['…the same, seen by the props rule', 'props', /SwapsSection is drawn by no place/,
    [{ node: (t) => element(t, 'SwapsSection'), to: removed, what: 'the Swaps element' }]],
  ['a section drawn twice (Swaps)', 'drawn', /2 draws of child 27 of the scroll before \("Swaps"\) \(in SettingsPricesScreen, SettingsPricesScreen\), not 1/,
    [{ node: (t) => element(t, 'SwapsSection'), to: (old) => `${old}\n      ${old}`, what: 'the Swaps element' }]],
  ['…the same, seen by the sections rule', 'sections', /SwapsSection is drawn by 2 places' children \(SettingsPricesScreen, SettingsPricesScreen\), not by one/,
    [{ node: (t) => element(t, 'SwapsSection'), to: (old) => `${old}\n      ${old}`, what: 'the Swaps element' }]],
  ['a component that is not a new section drawn twice (the app lock section)', 'sections', /AppPinSection is drawn by 2 places' children/,
    [{ node: (t) => element(t, 'AppPinSection'), to: (old) => `${old}\n      ${old}`, what: 'the app lock element' }]],
  ['the line under the sections drawn twice (the non-custodial line)', 'drawn', /2 draws of child 30 of the scroll before \(<Text style=\{\[styles\.about/,
    [[ROUTE_FILE, '      <Text style={[styles.about, { color: theme.textMuted }]}>', '      <Text style={[styles.about, { color: theme.textMuted }]}>\n        <T>Shiba Wallet is non-custodial: keys are generated, stored and used\n        only on this device.</T>\n      </Text>\n      <Text style={[styles.about, { color: theme.textMuted }]}>']]],
  ['a section drawn under a condition (Prices)', 'drawn', /no place draws child 9 of the scroll before \("Prices"\), not 1/,
    [{ node: (t) => element(t, 'PricesSection'), to: (old) => `{showFiat ? ${old} : null}`, what: 'the Prices element' }]],
  ['…the same, seen by the sections rule', 'sections', /PricesSection has 1 elements in the parts, 1 of them not a plain child of a place/,
    [{ node: (t) => element(t, 'PricesSection'), to: (old) => `{showFiat ? ${old} : null}`, what: 'the Prices element' }]],
  ['a section drawn inside another element of its place (Swaps in a View)', 'sections', /SwapsSection has 1 elements in the parts, 1 of them not a plain child of a place/,
    [{ node: (t) => element(t, 'SwapsSection'), to: (old) => `<View>${old}</View>`, what: 'the Swaps element' }]],
  ['an element dropped from a section (Backup\'s first element)', 'drawn', /no place draws child 2 of the scroll before \("Backup"\), not 1/,
    [{ node: (t) => firstChildElement(returned(t, 'BackupSection'))[0], to: removed, what: "Backup's first element" }]],
  ['an attribute of a section changed (the wipe button no longer drawn as destructive)', 'drawn', /no place draws child 29 of the scroll before \("Danger zone"\), not 1/,
    [{
      node: (t) => {
        let found = null;
        walk(returned(t, 'DangerZoneSection'), (n) => {
          if (!found && ts.isJsxAttribute(n) && n.name.getText() === 'variant') found = n.initializer;
          return !found;
        });
        return found;
      },
      to: '"primary"', what: 'the variant of the Danger zone button',
    }]],
  ['a prop renamed (Swaps handed reloadSwapConfig as reload)', 'props', /SwapsSection is handed reload, which it was not handed before/,
    [{ node: (t) => attribute(t, 'SwapsSection', 'reloadSwapConfig')?.name ?? null, to: 'reload', what: 'the name of the reloadSwapConfig attribute of Swaps' }]],
  ['a prop added (Swaps also handed hideAmounts)', 'props', /SwapsSection is handed hideAmounts, which it was not handed before/,
    [{ node: (t) => attribute(t, 'SwapsSection', 'accounts'), to: (old) => `${old}\n        hideAmounts={hideAmounts}`, what: 'the accounts attribute of Swaps' }]],
  ['a prop handed from another name (Readiness handed protectionView as phraseState)', 'props', /ReadinessSection\.phraseState comes from other sources/,
    [{ node: (t) => attribute(t, 'ReadinessSection', 'phraseState')?.initializer ?? null, to: '{protectionView}', what: "Readiness's phraseState" }]],
  ['a value handed from another source (the indexers given every endpoint, not the EVM ones)', 'props', /HistoryIndexerSection\.evmEndpoints comes from other sources: source missing: evmEndpoints = endpoints\.filter/,
    [[SUB('SettingsNetworksScreen'), "  const evmEndpoints = endpoints.filter((e) => e.network.kind === 'evm-jsonrpc');", '  const evmEndpoints = endpoints;']]],
  ['the revealed phrase\'s state started from another value', 'props', /BackupSection\.revealed comes from other sources: source missing: revealed = useState<string \| null>\(null\)\[0\]/,
    [[SUB('SettingsAccountsScreen'), '  const [revealed, setRevealed] = useState<string | null>(null);', "  const [revealed, setRevealed] = useState<string | null>('');"]]],
  ['a handler changed under the same name (the reveal without its device check)', 'props', /BackupSection\.onReveal comes from other sources/,
    [[SUB('SettingsAccountsScreen'), "            const auth = await requireLocalAuth(t('prompt.phrase.reveal'), { kind: 'phrase' });\n", "            const auth = { ok: true, message: '' };\n"]]],
  ['the app lock section handed another scroll callback', 'props', /AppPinSection\.scrollTo comes from other sources/,
    [{ node: (t) => attribute(t, 'AppPinSection', 'scrollTo')?.initializer ?? null, to: '{(y: number) => scrollRef.current?.scrollTo({ y })}', what: "the app lock section's scrollTo" }]],
  ['the wipe button handed another step (the Danger zone given the records export only)', 'props', /DangerZoneSection\.onWipe comes from other sources/,
    [{ node: (t) => attribute(t, 'DangerZoneSection', 'onWipe')?.initializer ?? null, to: '{() => void loadRecoveryRecords()}', what: "the Danger zone's onWipe" }]],
  ['the import link opening another screen', 'props', /AccountsSection\.onImportKey comes from other sources/,
    [{ node: (t) => attribute(t, 'AccountsSection', 'onImportKey')?.initializer ?? null, to: "{() => navigation.navigate('Receive')}", what: "the accounts section's onImportKey" }]],
];
for (const [name, rule, pattern, edits] of PLACE_MUTANTS) check(`mutant caught (${rule}): ${name}`, ...mutantCaught(appSource, edits, (t) => problemsOf(t, before)[rule].some((m) => pattern.test(m))));

// The steps of the type scale in the stylesheet: each mutant must make the
// named rule report the problem the pattern describes.
const STYLES_FILE = 'src/screens/settings/styles.ts';
const caughtAs = (rule, pattern) => (t) => problemsOf(t, before)[rule].some((m) => pattern.test(m));
const STEP_MUTANTS = [
  ['a token at another step (the section title at title2)', 'styles', /settings\/styles\.ts styles\.sectionTitle names typeScale\.title2\.fontSize; the type-scale list says title3/,
    [[STYLES_FILE, '  sectionTitle: {\n    fontSize: typeScale.title3.fontSize,', '  sectionTitle: {\n    fontSize: typeScale.title2.fontSize,']]],
  ['a token at another step that draws the same size (the sub-title at bodyStrong, 16 like headline)', 'styles', /styles\.subTitle names typeScale\.bodyStrong\.fontSize; the type-scale list says headline/,
    [[STYLES_FILE, '  subTitle: {\n    fontSize: typeScale.headline.fontSize,', '  subTitle: {\n    fontSize: typeScale.bodyStrong.fontSize,']]],
  ['a weight token whose step draws another weight (the readiness chip\'s 700 named by caption, which has none)', 'styles', /styles\.readinessChipText is drawn at weight undefined by typeScale\.caption\.fontWeight; before it was 700/,
    [[STYLES_FILE, "  readinessChipText: {\n    fontSize: typeScale.caption.fontSize,\n    fontWeight: '700',", '  readinessChipText: {\n    fontSize: typeScale.caption.fontSize,\n    fontWeight: typeScale.caption.fontWeight,']]],
  ['a token in a style the type-scale list does not hold (the chip row\'s layout given a size)', 'styles', /styles\.choiceChips names typeScale\.body\.fontSize; the type-scale list has no such place/,
    [[STYLES_FILE, '  choiceChips: {\n', '  choiceChips: {\n    fontSize: typeScale.body.fontSize,\n']]],
  ['typeScale taken from another module', 'styles', /settings\/styles\.ts names typeScale, which it does not import from src\/theme-tokens\.ts/,
    [[STYLES_FILE, "import { typeScale } from '../../theme-tokens';", "import { typeScale } from '../../theme';"]]],
  ['a literal changed that the list does not cover (the text fields\' size written as 15)', 'styles', /style endpointInput changed: .*fontSize: 15/,
    [[STYLES_FILE, '    paddingHorizontal: 12,\n    fontSize: typeScale.body.fontSize,', '    paddingHorizontal: 12,\n    fontSize: 15,']]],
  ['a literal changed that the list does not cover (the hint\'s line height 19 to 20)', 'styles', /style hint changed: .*lineHeight: 20/,
    [[STYLES_FILE, '    fontSize: typeScale.footnote.fontSize,\n    lineHeight: 19,', '    fontSize: typeScale.footnote.fontSize,\n    lineHeight: 20,']]],
  ['a kept weight changed (the toggle label 600 to 700)', 'strings', /string (missing: 600|new: 700)/,
    [[STYLES_FILE, "  toggleLabel: {\n    fontSize: typeScale.body.fontSize,\n    fontWeight: '600',", "  toggleLabel: {\n    fontSize: typeScale.body.fontSize,\n    fontWeight: '700',"]]],
  ['…the same, seen by the styles rule', 'styles', /style toggleLabel changed: .*fontWeight: '700'/,
    [[STYLES_FILE, "  toggleLabel: {\n    fontSize: typeScale.body.fontSize,\n    fontWeight: '600',", "  toggleLabel: {\n    fontSize: typeScale.body.fontSize,\n    fontWeight: '700',"]]],
];
for (const [name, rule, pattern, edits] of STEP_MUTANTS) check(`mutant caught (${rule}): ${name}`, ...mutantCaught(appSource, edits, caughtAs(rule, pattern)));
// The list changed under the real tree: each must make rule 4 fail by name.
const listMutant = (name, pattern, change) => {
  const copy = JSON.parse(JSON.stringify(TYPE_SCALE_LIST));
  let found;
  try {
    if (change(copy) === false) {
      check(`mutant caught (styles): ${name}`, false, 'the mutant could not be built: its place is not in the type-scale list');
      return;
    }
    found = problemsOf(appSource, before, copy).styles;
  } catch (e) {
    check(`mutant caught (styles): ${name}`, false, `the mutant could not be built or the rule threw: ${e && e.message}`);
    return;
  }
  check(`mutant caught (styles): ${name}`, found.some((m) => pattern.test(m)), `expected ${pattern}; found ${JSON.stringify(found.slice(0, 4))}`);
};
const listed = (copy, place) => copy.places.find((p) => p.file === STYLES_FILE && p.place === place);
listMutant('a listed move taken out of the list (the text fields\' row removed)', /styles\.endpointInput is drawn at 15 by typeScale\.body\.fontSize, not at 14 as before, and the type-scale list records no move/, (c) => {
  const p = listed(c, 'styles.endpointInput');
  if (!p) return false;
  delete p.row;
});
listMutant('a listed move taken out of the list (the text fields\' place removed)', /styles\.endpointInput names typeScale\.body\.fontSize; the type-scale list has no such place/, (c) => {
  const i = c.places.findIndex((p) => p.file === STYLES_FILE && p.place === 'styles.endpointInput');
  if (i < 0) return false;
  c.places.splice(i, 1);
});
listMutant('a move the list does not record: a size before rewritten in the list (the hint 13 recorded as 12, so the step draws another size)', /styles\.hint is drawn at 13 by typeScale\.footnote\.fontSize, not at 12 as before/, (c) => {
  const p = listed(c, 'styles.hint');
  if (!p) return false;
  p.before.fontSize = 12;
});
listMutant('a place recorded at another step than the stylesheet names (the about line at footnote)', /styles\.about names typeScale\.caption\.fontSize; the type-scale list says footnote/, (c) => {
  const p = listed(c, 'styles.about');
  if (!p) return false;
  p.step = 'footnote';
});
{
  let found;
  try {
    found = problemsOf(appSource, before, TYPE_SCALE_LIST, { ...SCALE, body: { fontSize: 16 } }).styles;
  } catch (e) {
    found = [`the rule threw: ${e && e.message}`];
  }
  check('mutant caught (styles): a step of the scale changed under the stylesheet (body 15 to 16, which would draw the text fields at 16)',
    found.some((m) => /styles\.endpointInput is drawn at 16 by typeScale\.body\.fontSize, not at 14 as before/.test(m)), JSON.stringify(found.slice(0, 4)));
}
// Rule 9, the places asked of the string table: each mutant of the tree must
// make the named rule report it, and each mutant of the list, the record or
// the table must make rule 9 report the problem the pattern describes.
const CUSTOM = 'src/screens/settings/CustomNetworksSection.tsx';
const READ_ONLY_NOW = "<WarningBox>{t('settings.custom.readOnly')}</WarningBox>";
const SYMBOL_NOW = "{t('settings.custom.symbolNote')}";
const WC_SECTION = 'src/screens/settings/WalletConnectSection.tsx';
const MOVE_MUTANTS = [
  ['a listed place that hands on the English asking for the Spanish instead (the clear button\'s label)', 'moves', /settings\.wc\.clear\.label'\), is found 0 times, not once/,
    [[WC_SECTION, "label: translateIn('en', 'settings.wc.clear.label'),", "label: translateIn('es', 'settings.wc.clear.label'),"]]],
  ['a listed place that hands on the English asking for another entry (the clear button\'s label shows its title)', 'moves', /settings\.wc\.clear\.label'\), is found 0 times, not once/,
    [[WC_SECTION, "label: translateIn('en', 'settings.wc.clear.label'),", "label: translateIn('en', 'settings.wc.clear.title'),"]]],
  ['a listed place showing another entry (the symbol note asks for the read-only sentence)', 'moves', /settings\.custom\.symbolNote'\)\} is found 0 times, not once/,
    [[CUSTOM, SYMBOL_NOW, "{t('settings.custom.readOnly')}"]]],
  ['…the same, seen by the elements rule', 'jsx', /element (missing|new): CustomNetworksSection/,
    [[CUSTOM, SYMBOL_NOW, "{t('settings.custom.readOnly')}"]]],
  ['a listed place drawn twice (the read-only warning)', 'moves', /readOnly'\)\}<\/WarningBox> is found 2 times, not once/,
    [[CUSTOM, READ_ONLY_NOW, `${READ_ONLY_NOW}\n          ${READ_ONLY_NOW}`]]],
  ['a place the list does not hold asked of the table (the Reset button\'s title)', 'jsx', /element (missing|new): CustomNetworksSection/,
    [[CUSTOM, 'title="Reset custom networks"', "title={t('settings.custom.reset')}"]]],
  ['…the same, seen by the strings rule', 'strings', /string missing: Reset custom networks/,
    [[CUSTOM, 'title="Reset custom networks"', "title={t('settings.custom.reset')}"]]],
  ['a statement added to the section that holds the listed places (a useI18n() call)', 'functions', /CustomNetworksSection changed/,
    [[CUSTOM, '  const theme = useTheme();\n  const fieldLabel = useFieldLabels();', '  const theme = useTheme();\n  useI18n();\n  const fieldLabel = useFieldLabels();']]],
];
for (const [name, rule, pattern, edits] of MOVE_MUTANTS) check(`mutant caught (${rule}): ${name}`, ...mutantCaught(appSource, edits, caughtAs(rule, pattern)));
const movesMutant = (name, pattern, change) => {
  const moves = JSON.parse(JSON.stringify(STRING_TABLE_MOVES));
  const record = JSON.parse(JSON.stringify(WALLET_WORDS_RECORD));
  let language = LANGUAGE;
  let found;
  try {
    const built = change({ moves, record });
    if (built === false) {
      check(`mutant caught (moves): ${name}`, false, 'the mutant could not be built: its place or constant is not listed');
      return;
    }
    if (built) language = built;
    found = problemsOf(appSource, before, TYPE_SCALE_LIST, SCALE, moves, record, language).moves;
  } catch (e) {
    check(`mutant caught (moves): ${name}`, false, `the mutant could not be built or the rule threw: ${e && e.message}`);
    return;
  }
  check(`mutant caught (moves): ${name}`, found.some((m) => pattern.test(m)), `expected ${pattern}; found ${JSON.stringify(found.slice(0, 4))}`);
};
const symbolMove = (moves) => moves.find((m) => m[3] === 'NATIVE_SYMBOL_NOTE');
movesMutant('the constant recorded with other English than the entry the place asks for', /the English entry of settings\.custom\.symbolNote is not the value recorded for NATIVE_SYMBOL_NOTE/, ({ record }) => {
  if (!record.constants.NATIVE_SYMBOL_NOTE) return false;
  record.constants.NATIVE_SYMBOL_NOTE.en += ' Check it twice.';
});
movesMutant('a place whose text before is not in the record (another constant named)', /the record holds no element with \{localize\(NATIVE_SYMBOL_HINT\)\}/, ({ moves }) => {
  const m = symbolMove(moves);
  if (!m) return false;
  m[2] = '{localize(NATIVE_SYMBOL_HINT)}';
});
movesMutant('a place listed against a constant recorded as another entry', /asks for settings\.custom\.symbolNote; CUSTOM_NETWORKS_READ_ONLY_MESSAGE was recorded as settings\.custom\.readOnly/, ({ moves }) => {
  const m = symbolMove(moves);
  if (!m) return false;
  m[3] = 'CUSTOM_NETWORKS_READ_ONLY_MESSAGE';
});
movesMutant('a place that hands on the English, its constant recorded with other English than the entry', /the English entry of settings\.wc\.clear\.label is not the value recorded for WC_PROJECT_ID_CLEAR_LABEL/, ({ record }) => {
  if (!record.constants.WC_PROJECT_ID_CLEAR_LABEL) return false;
  record.constants.WC_PROJECT_ID_CLEAR_LABEL.en += ' now';
});
movesMutant('a place that hands on the English listed against a constant recorded as another entry', /asks for settings\.wc\.clear\.label; WC_PROJECT_ID_CLEAR_CONFIRM_TITLE was recorded as settings\.wc\.clear\.title/, ({ moves }) => {
  const m = moves.find((row) => row[3] === 'WC_PROJECT_ID_CLEAR_LABEL');
  if (!m) return false;
  m[3] = 'WC_PROJECT_ID_CLEAR_CONFIRM_TITLE';
});
movesMutant('a constant the record of the wallet\'s words does not hold', /the record of the wallet's words has no constant NATIVE_SYMBOL_NOTE/, ({ record }) => {
  if (!record.constants.NATIVE_SYMBOL_NOTE) return false;
  delete record.constants.NATIVE_SYMBOL_NOTE;
});
{
  // A place written back without the import of the constant its handler read: the props rule no longer finds where
  // the name came from.
  const moves = JSON.parse(JSON.stringify(STRING_TABLE_MOVES));
  const row = moves.find((m) => m[3] === 'PROTECT_CONFIRM_TITLE');
  if (!row || typeof row[4] !== 'string') {
    check('mutant caught (props): a place written back without the import its handler read', false, 'the mutant could not be built: the place is not listed with an import');
  } else {
    row.length = 4;
    const found = problemsOf(appSource, before, TYPE_SCALE_LIST, SCALE, moves).props;
    check('mutant caught (props): a place written back without the import its handler read', found.some((x) => /source missing: PROTECT_CONFIRM_TITLE = import/.test(x)), JSON.stringify(found.slice(0, 3)));
  }
}
movesMutant('a place showing one of two constants that asks for their ids in the other order', /asks for settings\.autoLock\.hintWithPin; AUTO_LOCK_HINT_WITH_PASSPHRASE was recorded as settings\.autoLock\.hintWithPassphrase/, ({ moves }) => {
  const m = moves.find((x) => Array.isArray(x[3]) && x[3][0] === 'AUTO_LOCK_HINT_WITH_PASSPHRASE');
  if (!m) return false;
  m[3] = [m[3][1], m[3][0]];
});
movesMutant('a place showing one of two constants listed with one constant only', /asks for 2 ids for 1 constants \(AUTO_LOCK_WITH_PASSPHRASE_NOTE\)/, ({ moves }) => {
  const m = moves.find((x) => Array.isArray(x[3]) && x[3][0] === 'AUTO_LOCK_WITH_PASSPHRASE_NOTE');
  if (!m) return false;
  m[3] = m[3][0];
});
movesMutant('the Spanish entry no longer what localize made of the constant', /the Spanish entry of settings\.custom\.symbolNote is not what localize made of NATIVE_SYMBOL_NOTE/, () => ({
  translateIn: (lang, id, params) => (lang === 'es' && id === 'settings.custom.symbolNote' ? 'Otra frase.' : LANGUAGE.translateIn(lang, id, params)),
  localizeIn: LANGUAGE.localizeIn,
}));
// The device prompts' places (DEVICE_PROMPT_MOVES): each way one could pass the rule wrongly is refused.
const promptMovesMutant = (name, pattern, change) => {
  const promptMoves = JSON.parse(JSON.stringify(DEVICE_PROMPT_MOVES));
  let language = LANGUAGE;
  let found;
  try {
    const built = change(promptMoves);
    if (built === false) {
      check(`mutant caught (moves): ${name}`, false, 'the mutant could not be built: its place is not listed');
      return;
    }
    if (built) language = built;
    found = problemsOf(appSource, before, TYPE_SCALE_LIST, SCALE, STRING_TABLE_MOVES, WALLET_WORDS_RECORD, language, SECTIONS_BEFORE, promptMoves).moves;
  } catch (e) {
    check(`mutant caught (moves): ${name}`, false, `the mutant could not be built or the rule threw: ${e && e.message}`);
    return;
  }
  check(`mutant caught (moves): ${name}`, found.some((m) => pattern.test(m)), `expected ${pattern}; found ${JSON.stringify(found.slice(0, 4))}`);
};
const promptLanguage = (lang0, id0, text) => ({
  translateIn: (lang, id, params) => (lang === lang0 && id === id0 ? text : LANGUAGE.translateIn(lang, id, params)),
  localizeIn: LANGUAGE.localizeIn,
});
promptMovesMutant('a device prompt whose English entry is not its English before', /the English entry of prompt\.phrase\.reveal is not the prompt's English before/,
  () => promptLanguage('en', 'prompt.phrase.reveal', 'Reveal the recovery phrase'));
promptMovesMutant('a device prompt without a Spanish draft (its Spanish entry the English)', /the Spanish entry of prompt\.customNetwork\.remove is the English/,
  () => promptLanguage('es', 'prompt.customNetwork.remove', 'Remove the network and its spending limits'));
promptMovesMutant('a device prompt listed with English the text before does not hold', /neither the text before nor the declaration written back holds 'Remove the network and its spending limit'/, (moves) => {
  const row = moves.find((m) => m[2].includes('Remove the network'));
  if (!row) return false;
  row[3] = 'Remove the network and its spending limit';
});
promptMovesMutant('a device prompt place whose text before is not in the record', /the record holds no element with requireLocalAuth\('Reveal the recovery phrase'/, (moves) => {
  const row = moves.find((m) => m[2].includes('Reveal recovery phrase'));
  if (!row) return false;
  row[2] = "requireLocalAuth('Reveal the recovery phrase', { kind: 'phrase' })";
});
{
  // A place written back without the declaration of the constant the file declared: the strings rule misses its English.
  const promptMoves = JSON.parse(JSON.stringify(DEVICE_PROMPT_MOVES));
  const row = promptMoves.find((m) => typeof m[4] === 'string');
  if (!row) {
    check('mutant caught (strings): a device prompt written back without the declaration of its constant', false, 'the mutant could not be built: no place is listed with a declaration');
  } else {
    row.length = 4;
    const found = problemsOf(appSource, before, TYPE_SCALE_LIST, SCALE, STRING_TABLE_MOVES, WALLET_WORDS_RECORD, LANGUAGE, SECTIONS_BEFORE, promptMoves).strings;
    check('mutant caught (strings): a device prompt written back without the declaration of its constant', found.some((x) => /string missing: Check the new passphrase against your recovery phrase/.test(x)), JSON.stringify(found.slice(0, 3)));
  }
}

// Each coupling cut: the prop dropped from the first section that reads it.
for (const [state, readers] of COUPLINGS) {
  check(`mutant caught (couplings): ${state} no longer handed to ${readers[0]}`, ...mutantCaught(appSource, [{
    node: (t) => {
      const e = placeElement(t, readers[0]);
      const opening = ts.isJsxSelfClosingElement(e) ? e : e.openingElement;
      return opening.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === state);
    },
    to: '', what: `the ${state} attribute of ${readers[0]}`,
  }], caughtBy('couplings')));
}

// ---------------------------------------------------------------------------
// The index of sub-screens: mutants of the real tree for the rules over the
// places, then the rules the index adds (the sub-screens' titles, the anchors,
// the callers, the allow lists, the paths in the string tables, the sentences
// that send the user to Settings, and the row component), each with its
// mutants
// ---------------------------------------------------------------------------

console.log('check-settings-split: the index of sub-screens (mutants planted in the real tree)');
const RETRY = '  useFocusEffect(\n    useCallback(() => {\n      void appScreenProtection().retryIfFailed();\n    }, []),\n  );\n';
const PRICES_ELEMENT_TEXT = '<PricesSection showFiat={showFiat} setShowFiat={setShowFiat} priceConfig={priceConfig} reloadPriceConfig={reloadPriceConfig} />';
const INDEX_MUTANTS = [
  ['a section drawn on two sub-screens (Prices also on Tokens and contacts)', 'sections', /PricesSection is drawn by 2 places' children \(SettingsTokensScreen, SettingsPricesScreen\), not by one/,
    [[SUB('SettingsTokensScreen'), '      <ContactsSection navigation={navigation} />\n', `      <ContactsSection navigation={navigation} />\n      ${PRICES_ELEMENT_TEXT}\n`]]],
  ['…the same, seen by the drawn rule', 'drawn', /2 draws of child 9 of the scroll before \("Prices"\) \(in SettingsTokensScreen, SettingsPricesScreen\), not 1/,
    [[SUB('SettingsTokensScreen'), '      <ContactsSection navigation={navigation} />\n', `      <ContactsSection navigation={navigation} />\n      ${PRICES_ELEMENT_TEXT}\n`]]],
  ['…the same, seen by the index rule', 'index', /SettingsTokensScreen draws \[TokensSection, TokenApprovalsSection, ContactsSection, PricesSection\]/,
    [[SUB('SettingsTokensScreen'), '      <ContactsSection navigation={navigation} />\n', `      <ContactsSection navigation={navigation} />\n      ${PRICES_ELEMENT_TEXT}\n`]]],
  ['a section moved to another group (Contacts drawn on Connections)', 'index', /SettingsConnectionsScreen draws \[WalletConnectSection, AppsSection, ContactsSection\]/,
    [[SUB('SettingsTokensScreen'), '\n      <ContactsSection navigation={navigation} />\n', '\n'],
      [SUB('SettingsConnectionsScreen'), '      <AppsSection navigation={navigation} />\n', '      <AppsSection navigation={navigation} />\n      <ContactsSection navigation={navigation} />\n']]],
  ['a section dropped from its sub-screen (Swaps), seen by the index rule', 'index', /SettingsPricesScreen draws \[PricesSection, <View style=\{\{ marginTop: -styles\.content\.gap \}\}/,
    [{ node: (t) => element(t, 'SwapsSection'), to: removed, what: 'the Swaps element' }]],
  ['a sub-screen whose row is gone (Tokens and contacts)', 'places', /the sub-screen SettingsTokens cannot be opened from Settings/,
    [[ROUTE_FILE, "        <ListRow title={t('settings.group.tokens')} onPress={() => navigation.navigate('SettingsTokens')} />\n", '']]],
  ['…the same, seen by the index rule', 'index', /block 1 of the index draws 7 children, not 8 rows/,
    [[ROUTE_FILE, "        <ListRow title={t('settings.group.tokens')} onPress={() => navigation.navigate('SettingsTokens')} />\n", '']]],
  ['a sub-screen opened only through a variable is not followed', 'places', /the sub-screen SettingsTokens cannot be opened from Settings/,
    [[ROUTE_FILE, "onPress={() => navigation.navigate('SettingsTokens')}", 'onPress={() => navigation.navigate(TOKENS_ROUTE as never)}']]],
  ['a sub-screen that is no route (App.tsx does not register Tokens and contacts), so its sections are in no place', 'drawn', /no place draws child 22 of the scroll before \("Contacts"\), not 1/,
    [['App.tsx', "            <Stack.Screen name=\"SettingsTokens\" component={SettingsTokensScreen} options={{ title: tx('Tokens and contacts') }} />\n", '']]],
  ['…the same, seen by the index rule', 'index', /the sub-screens are \[.*\], not \[/,
    [['App.tsx', "            <Stack.Screen name=\"SettingsTokens\" component={SettingsTokensScreen} options={{ title: tx('Tokens and contacts') }} />\n", '']]],
  ['a prop from another source in a sub-screen (Swaps handed every account, not the wallet\'s accounts)', 'props', /SwapsSection\.accounts comes from other sources: source missing: accounts = useWallet\(\)\.accounts/,
    [[SUB('SettingsPricesScreen'), '  const { accounts } = useWallet();', '  const { accountList: accounts } = useWallet();']]],
  ['the network part dropped from the Networks sub-screen', 'drawn', /no place draws child 28 of the scroll before \("Developer"\), not 1/,
    [{ node: (t) => element(t, 'NetworkChoiceSection'), to: removed, what: 'the network part\'s element' }]],
  ['the network part opened otherwise than the Developer part', 'drawn', /NetworkChoiceSection's element is not opened as DeveloperSection's is/,
    [['src/screens/settings/NetworkChoiceSection.tsx', '      <View style={styles.section}>\n        <Text accessibilityRole="header" style={[styles.toggleLabel', '      <View style={styles.content}>\n        <Text accessibilityRole="header" style={[styles.toggleLabel']]],
  ['the network part without the layer-1 cost note, so it cannot be read with the Developer part', 'drawn', /NetworkChoiceSection draws no child that names l1CostInGas/,
    [['src/screens/settings/NetworkChoiceSection.tsx', '        {evmChain.l1CostInGas ? (\n          <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(l1CostInGasNote(evmChain))}</Text>\n        ) : null}\n', '']]],
  ['a text change made otherwise than listed (the sessions section titled "Session")', 'drawn', /SessionKeysSection\.tsx: the changed text "<T>Sessions<\/T>" is found 0 times, not once/,
    [['src/screens/settings/SessionKeysSection.tsx', '<T>Sessions</T>', '<T>Session</T>']]],
  ['a sub-screen\'s scroll opened otherwise (Networks without the drag that ends a pending anchor)', 'index', /SettingsNetworksScreen's scroll is opened as .*, not as ROOTS says/,
    [[SUB('SettingsNetworksScreen'), '      onScrollBeginDrag={() => {\n        pendingSection.current = null;\n      }}\n', '']]],
  ['a statement that is not from before in a sub-screen', 'statements', /SettingsTokensScreen: a statement that is not from before: const extra = 1;/,
    [[SUB('SettingsTokensScreen'), '  const theme = useTheme();\n', '  const theme = useTheme();\n  const extra = 1;\n']]],
  ['a statement copied where COPIES does not list it (the scroll\'s ref in Tokens and contacts)', 'statements', /scrollRef stands in .*SettingsTokensScreen.*; COPIES lists/,
    [[SUB('SettingsTokensScreen'), '  const theme = useTheme();\n', '  const theme = useTheme();\n  const scrollRef = useRef<ScrollView>(null);\n']]],
  ['a copy changed (the readiness list reads the phrase\'s protection without its fallback)', 'functions', /SettingsReadinessScreen\/reloadProtection changed/,
    [[SUB('SettingsReadinessScreen'), 'storageProtection().then(setProtection, () => setProtection(null));', 'storageProtection().then(setProtection);']]],
  ['a read on focus turned into a read on mount (the readiness list\'s protection)', 'statements', /SettingsReadinessScreen: the read useFocusEffect\(reloadProtection\); stands there 0 times, not once/,
    [[SUB('SettingsReadinessScreen'), '  useFocusEffect(reloadProtection);', '  useEffect(reloadProtection, [reloadProtection]);']]],
  ['the screen protection\'s retry dropped from the index', 'statements', /SettingsScreen: the read useFocusEffect\( useCallback\(\(\) => \{ void appScreenProtection\(\)\.retryIfFailed\(\); \}, \[\]\), \); stands there 0 times/,
    [[ROUTE_FILE, RETRY, '']]],
  ['a row that opens another route (the Danger zone\'s row opens Developer)', 'index', /row 3 of block 2 of the index is .*navigate\('SettingsDeveloper'\)/,
    [[ROUTE_FILE, "onPress={() => navigation.navigate('SettingsDanger')}", "onPress={() => navigation.navigate('SettingsDeveloper')}"]]],
  ['…the same, seen by the places rule', 'places', /the sub-screen SettingsDanger cannot be opened from Settings/,
    [[ROUTE_FILE, "onPress={() => navigation.navigate('SettingsDanger')}", "onPress={() => navigation.navigate('SettingsDeveloper')}"]]],
  ['the Danger zone\'s row not drawn as dangerous', 'index', /row 3 of block 2 of the index is <ListRow title=\{t\('settings\.section\.danger'\)\} onPress/,
    [[ROUTE_FILE, "title={t('settings.section.danger')} danger onPress", "title={t('settings.section.danger')} onPress"]]],
  ['a row without its value (Prices and swaps)', 'index', /row 7 of block 1 of the index is <ListRow title=\{t\('settings\.group\.prices'\)\} onPress/,
    [[ROUTE_FILE, ' value={pricesValue}', '']]],
  ['two sub-screens in the other order (Tokens and contacts registered before Connections)', 'index', /the sub-screens are \[.*SettingsTokens, SettingsConnections.*\], not \[/,
    [['App.tsx', "            <Stack.Screen name=\"SettingsConnections\" component={SettingsConnectionsScreen} options={{ title: tx('Connections') }} />\n            <Stack.Screen name=\"SettingsTokens\" component={SettingsTokensScreen} options={{ title: tx('Tokens and contacts') }} />\n",
      "            <Stack.Screen name=\"SettingsTokens\" component={SettingsTokensScreen} options={{ title: tx('Tokens and contacts') }} />\n            <Stack.Screen name=\"SettingsConnections\" component={SettingsConnectionsScreen} options={{ title: tx('Connections') }} />\n"]]],
];
for (const [name, rule, pattern, edits] of INDEX_MUTANTS) check(`mutant caught (${rule}): ${name}`, ...mutantCaught(appSource, edits, caughtAs(rule, pattern)));

// The sub-screens' titles: App.tsx registers each route of GROUPS once, with its component and, as its header's
// title, the English of its row's title (the header translates it).
const { en: EN } = await import('../src/i18n/en.ts');
const { es: ES } = await import('../src/i18n/es.ts');
const ROW_TITLE = Object.fromEntries(INDEX_ROWS.flat().map(([id, route]) => [route, id]));
function titleProblems(q, en = EN) {
  const app = q.text('App.tsx');
  return GROUPS.flatMap(([route, component]) => {
    const line = `<Stack.Screen name="${route}" component={${component}} options={{ title: tx('${en[ROW_TITLE[route]]}') }} />`;
    const n = app.split(line).length - 1;
    return n === 1 ? [] : [`App.tsx registers ${line} ${n} times, not once`];
  });
}
{
  const found = titleProblems(appSource);
  check('each sub-screen is registered once in App.tsx, its header titled with the English of its row\'s title (INDEX_ROWS)', found.length === 0, found.slice(0, 4).join('; '));
  check('mutant caught (titles): a sub-screen titled otherwise than its row (Tokens and contacts as "Tokens")',
    ...mutantCaught(appSource, [['App.tsx', "options={{ title: tx('Tokens and contacts') }}", "options={{ title: tx('Tokens') }}"]], (t) => titleProblems(t).some((m) => /SettingsTokens/.test(m))));
}

// The anchors: a screen may open a sub-screen at a section (the route's param `section`). Each id of
// SettingsSectionId is laid out (an onSectionLayout call naming it) exactly once, in a section or a place drawn by
// the sub-screen whose route takes it; the two routes' params are the ones listed; and every call that opens a
// screen of Settings at a section opens the sub-screen that lays it out.
const ANCHORS = { 'network-endpoints': 'SettingsNetworks', 'history-indexer': 'SettingsNetworks', 'nft-indexer': 'SettingsNetworks', swaps: 'SettingsPrices' };
const NAVIGATION_FILE = 'src/navigation.ts';
const NAVIGATION_LINES = [
  "export type SettingsSectionId = 'network-endpoints' | 'history-indexer' | 'nft-indexer' | 'swaps';",
  "  SettingsNetworks: { section?: Exclude<SettingsSectionId, 'swaps'> } | undefined;",
  "  SettingsPrices: { section?: 'swaps' } | undefined;",
  '  Settings: undefined;',
];
/** Every call in the app that opens a route of Settings by name: { rel, line, route, section, text }. */
function settingsCalls(q) {
  const out = [];
  const files = ['App.tsx'];
  const walkDir = (dir) => {
    for (const e of readdirSync(join(APP_DIR, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walkDir(rel);
      else if (/\.tsx?$/.test(e.name)) files.push(rel);
    }
  };
  walkDir('src');
  for (const rel of files) {
    const text = q.text(rel);
    for (const m of text.matchAll(/\b(?:navigate|push|replace)\(\s*'(Settings[A-Za-z]*)'\s*(?:,\s*\{\s*section:\s*'([^']+)'\s*\})?\s*\)/g)) {
      out.push({ rel, line: text.slice(0, m.index).split('\n').length, route: m[1], section: m[2] ?? null, text: m[0] });
    }
  }
  return out;
}
function anchorProblems(q) {
  const problems = [];
  const nav = q.text(NAVIGATION_FILE);
  for (const line of NAVIGATION_LINES) if (nav.split(line).length !== 2) problems.push(`${NAVIGATION_FILE} does not hold once: ${line}`);
  let r;
  try {
    r = readTree(q, before);
  } catch (e) {
    return [`the tree could not be read: ${e && e.message}`];
  }
  const laid = {};
  // The places' own onSectionLayout (a section's own member of that name, such as the app lock's, is another thing).
  for (const c of callSites(q, r.parts, 'onSectionLayout').filter((x) => x.text.startsWith('onSectionLayout('))) {
    const id = /^'([^']+)'$/.exec(c.args[0] ?? '')?.[1] ?? null;
    const section = r.sections.get(c.within) ?? null;
    const place = section ? section.place : r.places.find((pl) => pl.name === c.within) ?? null;
    if (id === null || !(id in ANCHORS)) {
      problems.push(`${c.rel}:${c.line} lays out ${c.args[0]}, which is no section id of ANCHORS`);
      continue;
    }
    laid[id] = [...(laid[id] ?? []), place ? place.route : `(${c.within}, in no place)`];
  }
  for (const [id, route] of Object.entries(ANCHORS)) {
    const at = laid[id] ?? [];
    if (at.length !== 1 || at[0] !== route) problems.push(`the section anchor '${id}' is laid out ${at.length} times${at.length ? ` (on ${at.join(', ')})` : ''}, not once on ${route}`);
  }
  for (const c of settingsCalls(q)) {
    if (c.section !== null && ANCHORS[c.section] !== c.route) problems.push(`${c.rel}:${c.line} opens ${c.route} at '${c.section}', which ${c.section in ANCHORS ? `is laid out on ${ANCHORS[c.section]}` : 'is no section id'}`);
  }
  return problems;
}
{
  const found = anchorProblems(appSource);
  check('each section anchor (ANCHORS) is laid out once, on the sub-screen whose route takes it; navigation.ts gives the two routes those params; every call that opens Settings at a section opens that sub-screen',
    found.length === 0, found.slice(0, 4).join('; '));
  const anchorMutant = (name, pattern, edits) => check(`mutant caught (anchors): ${name}`, ...mutantCaught(appSource, edits, (t) => anchorProblems(t).some((m) => pattern.test(m))));
  anchorMutant('an anchor that scrolls to nothing (the Swaps marker names "swap")', /the section anchor 'swaps' is laid out 0 times, not once on SettingsPrices/,
    [[SUB('SettingsPricesScreen'), "onSectionLayout('swaps',", "onSectionLayout('swap',"]]);
  anchorMutant('an anchor laid out on the wrong sub-screen (the NFT indexer\'s section on Prices and swaps)', /the section anchor 'nft-indexer' is laid out 2 times \(on SettingsNetworks, SettingsPrices\)/,
    [[SUB('SettingsPricesScreen'), "onSectionLayout('swaps',", "onSectionLayout('nft-indexer',"]]);
  anchorMutant('a caller that opens a sub-screen at a section it does not lay out (the NFTs screen\'s link to Prices and swaps)', /src\/screens\/NftsScreen\.tsx:\d+ opens SettingsPrices at 'nft-indexer'/,
    [['src/screens/NftsScreen.tsx', "navigation.navigate('SettingsNetworks', { section: 'nft-indexer' })", "navigation.navigate('SettingsPrices', { section: 'nft-indexer' })"]]);
  anchorMutant('the Networks route taking the Swaps anchor too', /does not hold once: +SettingsNetworks: \{ section\?: Exclude<SettingsSectionId, 'swaps'> \} \| undefined;/,
    [[NAVIGATION_FILE, "  SettingsNetworks: { section?: Exclude<SettingsSectionId, 'swaps'> } | undefined;", '  SettingsNetworks: { section?: SettingsSectionId } | undefined;']]);
}

// The callers: every call that opened Settings before opens what the report's table of callers says, one check per
// caller, and no other call in the app opens a route of Settings by name (the index's own rows aside).
const CALLERS = [
  ['App.tsx', "onPress={() => navigation.navigate('Settings')}", 'Home\'s gear opens the index', "onPress={() => navigation.navigate('SettingsAccounts')}"],
  ['src/screens/HomeScreen.tsx', "onManage={() => navigation.navigate('SettingsAccounts')}", 'the account switcher\'s "Manage accounts" opens Accounts and backup'],
  ['src/screens/SwapScreen.tsx', "onPress={() => navigation.navigate('SettingsPrices', { section: 'swaps' })}", 'Swap\'s "Open Settings" (no 0x key) opens Prices and swaps at Swaps'],
  ['src/screens/BrowserScreen.tsx', "onPress={() => navigation.navigate('SettingsNetworks')}", 'the browser\'s "Open Settings" under the network line opens Networks'],
  ['src/screens/ConnectionsScreen.tsx', "onPress={() => navigation.navigate('SettingsConnections')}", 'Connections\' "Open Settings" (WalletConnect off) opens Connections'],
  ['src/screens/InsightsScreen.tsx', "if (link === 'Endpoints') navigation.navigate('SettingsNetworks', { section: 'network-endpoints' });", 'the risk overview\'s Endpoints link opens Networks at the network endpoints'],
  ['src/screens/InsightsScreen.tsx', "Endpoints: 'SettingsNetworks',", 'the risk overview\'s table of link routes names Networks for its Endpoints link', "Endpoints: 'Settings',"],
  ['src/screens/NftsScreen.tsx', "onPress={() => navigation.navigate('SettingsNetworks', { section: 'nft-indexer' })}", 'the NFTs screen\'s "Open NFT indexer settings" opens Networks at the NFT indexer'],
  ['src/screens/ApprovalsScreen.tsx', "onPress={() => navigation.navigate('SettingsNetworks', { section: 'network-endpoints' })}", 'Approvals\' "Open network endpoint settings" opens Networks at the network endpoints'],
];
/** The text a caller's mutant puts in its place: the same call sent to the index (Home's gear: to Accounts and backup). */
const toIndex = (text) => text.replace(/'Settings[A-Za-z]+'(, \{ section: '[^']+' \})?/, "'Settings'");
function callerProblems(q) {
  const problems = [];
  for (const [rel, text] of CALLERS) {
    const n = q.text(rel).split(text).length - 1;
    if (n !== 1) problems.push(`${rel}: ${text} is found ${n} times, not once`);
  }
  for (const c of settingsCalls(q)) {
    const listed = CALLERS.some(([rel, text]) => rel === c.rel && text.includes(c.text));
    const row = c.rel === ROUTE_FILE && c.section === null && INDEX_ROUTES.includes(c.route);
    if (!listed && !row) problems.push(`${c.rel}:${c.line} opens ${c.route}${c.section ? ` at '${c.section}'` : ''}, which no caller of CALLERS is`);
  }
  return problems;
}
{
  const found = callerProblems(appSource);
  for (const [rel, text, why] of CALLERS) {
    const mine = found.filter((m) => m.startsWith(`${rel}: ${text} `));
    check(`caller: ${why} (${rel})`, mine.length === 0, mine.join('; '));
  }
  const others = found.filter((m) => !CALLERS.some(([rel, text]) => m.startsWith(`${rel}: ${text} `)));
  check('no other call in the app opens a route of Settings by name (the index\'s own rows aside)', others.length === 0, others.slice(0, 4).join('; '));
  for (const [rel, text, why, mutated] of CALLERS) {
    const to = mutated ?? toIndex(text);
    check(`mutant caught (callers): ${why}, sent ${mutated ? 'elsewhere' : 'to the index'} instead`,
      ...mutantCaught(appSource, [[rel, text, to]], (t) => callerProblems(t).some((m) => m === `${rel}: ${text} is found 0 times, not once`)));
  }
  check('mutant caught (callers): a new call that opens a sub-screen of Settings (Home opens Developer)',
    ...mutantCaught(appSource, [['src/screens/HomeScreen.tsx', "onManage={() => navigation.navigate('SettingsAccounts')}", "onManage={() => navigation.navigate('SettingsDeveloper')}"]],
      (t) => callerProblems(t).some((m) => /^src\/screens\/HomeScreen\.tsx:\d+ opens SettingsDeveloper, which no caller of CALLERS is$/.test(m))));
}

// The allow lists: a watch-only and a multi-signature account reach every sub-screen the index opens, as they
// reached the one scroll (wallet/watch-only.ts).
const WATCH_ONLY_FILE = 'src/wallet/watch-only.ts';
const ALLOW_LISTS = ['WATCH_ONLY_ALLOWED_ROUTES', 'MULTISIG_ALLOWED_ROUTES'];
/** The string elements of the array a file exports under `name`, or null. */
function exportedList(q, rel, name) {
  let out = null;
  walk(q.parse(rel), (n) => {
    if (out === null && ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer && ts.isArrayLiteralExpression(n.initializer)) {
      out = n.initializer.elements.filter((e) => ts.isStringLiteral(e)).map((e) => e.text);
    }
    return out === null;
  });
  return out;
}
function allowListProblems(q) {
  const problems = [];
  for (const list of ALLOW_LISTS) {
    const routes = exportedList(q, WATCH_ONLY_FILE, list);
    if (routes === null) {
      problems.push(`${WATCH_ONLY_FILE} exports no list ${list}`);
      continue;
    }
    for (const route of [SCREEN, ...INDEX_ROUTES]) if (!routes.includes(route)) problems.push(`${list} does not list ${route}`);
  }
  return problems;
}
{
  const found = allowListProblems(appSource);
  check('both allow lists of wallet/watch-only.ts (WATCH_ONLY_ALLOWED_ROUTES, MULTISIG_ALLOWED_ROUTES) list Settings and every route the index opens', found.length === 0, found.join('; '));
  for (const [list, route] of [['MULTISIG_ALLOWED_ROUTES', 'SettingsDanger'], ['WATCH_ONLY_ALLOWED_ROUTES', 'SettingsAccounts']]) {
    check(`mutant caught (allow lists): ${route} left out of ${list}`, ...mutantCaught(appSource, [{
      node: (t) => {
        let found = null;
        walk(t.parse(WATCH_ONLY_FILE), (n) => {
          if (!found && ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === list) {
            found = n.initializer.elements.find((e) => ts.isStringLiteral(e) && e.text === route) ?? null;
          }
          return !found;
        });
        return found;
      },
      to: "'SettingsElsewhere'", what: `${route} in ${list}`,
    }], (t) => allowListProblems(t).includes(`${list} does not list ${route}`)));
  }
}

// The paths in the string tables. A path is "Settings → {row} → {heading} → …" in English and "Ajustes → …" in
// Spanish (the Spanish table also holds English paths, in the texts made for someone else). {row} must be the
// title of a row of the index, in the table's language; each further element must be a text that the row's
// sub-screen draws (a section's title, a sub-heading, a label or a button, read from the sub-screen's file, the
// files of the sections it draws and the files of src/screens/settings/ those import), whole or without a trailing
// parenthetical ("Guardians" for "Guardians (social recovery)"). PATH_EXCEPTIONS names the entries that still hold
// an old path: each keeps it word for word until the literal it pairs with changes with it.
const PATH_EXCEPTIONS = [
  ['wc.perm.revokeNote', 'Settings → Session keys', 'Ajustes → Claves de sesión',
    'its English also stands as a <T> literal in src/components/wc-approval-sheet/PermissionRequestBody.tsx (line 147 on the base), a file this change does not edit; the entry and the literal change together later'],
  ['multisig.noBundler', 'Settings → Account Abstraction', 'Ajustes → Abstracción de cuentas',
    'its English is also the error src/wallet/aa-client.ts throws (lines 457 and 475 on the base), a literal outside the tables that changes later with the other literals'],
  ['spendingSol.confirm.unreadable', 'until they are reset in Settings.', 'hasta que se restablezcan en Ajustes.',
    'its English also stands as a <T> literal in src/components/SpendingPolicyViews.tsx (line 121 on the base), a file this change does not edit; it is one of the sentences that send the user to Settings (SENT_TO_SETTINGS) and gets its path with that literal'],
];
/** The texts the sub-screen of a place draws, in English and in Spanish: { en: Set, es: Set }. */
function drawnTexts(q, r, place, en, es) {
  const files = new Set([place.rel]);
  for (const c of r.components.filter((x) => x.place === place)) {
    const imported = q.imports(place.rel).find((i) => i.local === c.tag && !i.typeOnly);
    const rel = imported ? q.resolveModule(place.rel, imported.module) : null;
    if (rel) files.add(rel);
  }
  for (const rel of [...files]) {
    for (const i of q.imports(rel)) {
      const to = q.resolveModule(rel, i.module);
      if (to && to.startsWith('src/screens/settings/') && !files.has(to)) files.add(to);
    }
  }
  const idOf = new Map(Object.entries(en).map(([id, text]) => [text, id]));
  const texts = { en: new Set(), es: new Set() };
  const add = (english, id = idOf.get(english)) => {
    if (english) texts.en.add(english);
    if (id && es[id]) texts.es.add(es[id]);
  };
  // A text a file shows from a constant it imports: `export const NAME = '…'` in the file the import resolves to.
  const constantText = (rel, i) => {
    const from = q.resolveModule(rel, i.module);
    if (!from || from.startsWith('node_modules')) return null;
    let found = null;
    walk(q.parse(from), (n) => {
      if (found === null && ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === i.imported && n.initializer && ts.isStringLiteral(n.initializer)) found = n.initializer.text;
      return found === null;
    });
    return found;
  };
  for (const rel of files) {
    for (const i of q.imports(rel)) {
      const text = i.typeOnly || !/^[A-Z][A-Z0-9_]+$/.test(i.imported ?? '') ? null : constantText(rel, i);
      if (text !== null) add(text);
    }
    walk(q.parse(rel), (n) => {
      if (ts.isJsxText(n) && norm(n.getText()) !== '') add(norm(n.getText()));
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
        const call = n.parent;
        const accessor = ts.isCallExpression(call) && /^(t|translateIn)$/.test(call.expression.getText().split('.').at(-1));
        if (accessor && Object.hasOwn(en, n.text)) add(en[n.text], n.text);
        else add(n.text);
      }
      return true;
    });
  }
  for (const lang of ['en', 'es']) for (const text of [...texts[lang]]) texts[lang].add(text.replace(/\s*\([^()]*\)$/, ''));
  return texts;
}
function pathProblems(q, en = EN, es = ES) {
  let r;
  try {
    r = readTree(q, before);
  } catch (e) {
    return [`the tree could not be read: ${e && e.message}`];
  }
  const problems = [];
  const rows = INDEX_ROWS.flat().map(([id, route]) => ({ route, en: en[id], es: es[id] }));
  const drawn = new Map();
  const textsOf = (route) => {
    if (!drawn.has(route)) drawn.set(route, drawnTexts(q, r, r.places.find((pl) => pl.route === route), en, es));
    return drawn.get(route);
  };
  const boundary = (ch) => ch === undefined || !/[\p{L}\p{N}]/u.test(ch);
  const longest = (rest, at, names) => names.filter((x) => rest.startsWith(x, at) && boundary(rest[at + x.length])).sort((a, b) => b.length - a.length)[0] ?? null;
  for (const [table, tableName] of [[en, 'en.ts'], [es, 'es.ts']]) {
    for (const [id, text] of Object.entries(table)) {
      const exception = PATH_EXCEPTIONS.find(([x]) => x === id);
      if (exception) continue;
      for (const [prefix, lang] of [['Settings → ', 'en'], ['Ajustes → ', 'es']]) {
        for (let i = text.indexOf(prefix); i >= 0; i = text.indexOf(prefix, i + 1)) {
          const rest = text.slice(i + prefix.length);
          const row = longest(rest, 0, rows.map((x) => x[lang]));
          if (row === null) {
            problems.push(`${tableName} ${id}: "${prefix}${rest.slice(0, 50)}" names no row of the index`);
            continue;
          }
          const route = rows.find((x) => x[lang] === row).route;
          let at = row.length;
          while (rest.startsWith(' → ', at)) {
            at += 3;
            const name = longest(rest, at, [...textsOf(route)[lang]]);
            if (name === null) {
              problems.push(`${tableName} ${id}: after "${row}", "${rest.slice(at, at + 50)}" names nothing the ${route} sub-screen draws`);
              break;
            }
            at += name.length;
          }
        }
      }
    }
  }
  for (const [id, oldEn, oldEs] of PATH_EXCEPTIONS) {
    if (!(en[id] ?? '').includes(oldEn) || !(es[id] ?? '').includes(oldEs)) problems.push(`the exception ${id} no longer holds its old text ("${oldEn}", "${oldEs}"): take it off PATH_EXCEPTIONS and hold it to the rule`);
  }
  return problems;
}
{
  const found = pathProblems(appSource);
  check(`every "Settings → …" and "Ajustes → …" path in en.ts and es.ts names a row of the index and then what that row's sub-screen draws; the ${PATH_EXCEPTIONS.length} entries of PATH_EXCEPTIONS (${PATH_EXCEPTIONS.map(([id]) => id).join(', ')}) keep their old path word for word`,
    found.length === 0, found.slice(0, 6).join('; '));
  const tableMutant = (name, pattern, change) => {
    const en = { ...EN };
    const es = { ...ES };
    change(en, es);
    let found2;
    try {
      found2 = pathProblems(appSource, en, es);
    } catch (e) {
      found2 = [`the rule threw: ${e && e.message}`];
    }
    check(`mutant caught (paths): ${name}`, found2.some((m) => pattern.test(m)), `expected ${pattern}; found ${JSON.stringify(found2.slice(0, 3))}`);
  };
  tableMutant('a fourth entry with an old path (the NFTs screen\'s indexer sentence back to "Settings → NFT indexer")', /en\.ts nfts\.needIndexer: "Settings → NFT indexer/,
    (en) => { en['nfts.needIndexer'] = en['nfts.needIndexer'].replace('Settings → Networks → NFT indexer', 'Settings → NFT indexer'); });
  tableMutant('a Spanish path naming a heading the sub-screen does not draw (Redes → Indexadores)', /es\.ts nfts\.needIndexer: after "Redes", "Indexadores/,
    (_en, es) => { es['nfts.needIndexer'] = es['nfts.needIndexer'].replace(/Ajustes → Redes → [^.,;)]+/, 'Ajustes → Redes → Indexadores'); });
  tableMutant('a path whose heading is on another sub-screen (Swaps under Networks)', /en\.ts swap\.off: after "Networks", "Swaps/,
    (en) => { en['swap.off'] = en['swap.off'].replace('Settings → Prices and swaps → Swaps', 'Settings → Networks → Swaps'); });
  tableMutant('an exception whose entry changed (it must leave PATH_EXCEPTIONS)', /the exception multisig\.noBundler no longer holds its old text/,
    (en) => { en['multisig.noBundler'] = en['multisig.noBundler'].replace('Settings → Account Abstraction', 'Settings → Smart account → Account Abstraction'); });
}

// The sentences that send the user to Settings to act: each names where, by its path, in both languages.
const SENT_TO_SETTINGS = [
  ['lend.smart.unavailable', 'in Settings → Smart account;', 'en Ajustes → Cuenta inteligente;'],
  ['spl.send.noEndpoint', 'in Settings → Networks → Network endpoints first.', 'en Ajustes → Redes → Puntos de conexión de red primero.'],
  ['tokens.lookup.noEndpoint', 'in Settings → Networks → Network endpoints first.', 'en Ajustes → Redes → Puntos de conexión de red.'],
  ['connections.wc.offBody', 'in Settings → Connections → WalletConnect.', 'en Ajustes → Conexiones → WalletConnect.'],
  ['connections.wc.failed', 'in Settings → Connections and', 'en Ajustes → Conexiones y'],
  // spendingSol.confirm.unreadable is the sixth; it is on PATH_EXCEPTIONS until its literal can change with it.
];
function sentProblems(en = EN, es = ES) {
  const problems = [];
  for (const [id, inEn, inEs] of SENT_TO_SETTINGS) {
    if (!(en[id] ?? '').includes(inEn)) problems.push(`en.ts ${id} does not say "${inEn}"`);
    if (!(es[id] ?? '').includes(inEs)) problems.push(`es.ts ${id} does not say "${inEs}"`);
  }
  if (!PATH_EXCEPTIONS.some(([id]) => id === 'spendingSol.confirm.unreadable')) problems.push('spendingSol.confirm.unreadable is neither in SENT_TO_SETTINGS nor in PATH_EXCEPTIONS');
  return problems;
}
{
  const found = sentProblems();
  check(`the sentences that send the user to Settings name the place by its path, in English and in Spanish (${SENT_TO_SETTINGS.length}, and the sixth on PATH_EXCEPTIONS)`, found.length === 0, found.join('; '));
  const en = { ...EN, 'connections.wc.failed': EN['connections.wc.failed'].replace('in Settings → Connections and', 'in Settings and') };
  check('mutant caught (sent to Settings): WalletConnect\'s failure sends the user to Settings without a path', sentProblems(en).includes('en.ts connections.wc.failed does not say "in Settings → Connections and"'), JSON.stringify(sentProblems(en)));
}

// The row component: a screen reader hears one button whose label is the title, then the value; the chevron is
// hidden from it; the row is at least 48 dp high; a row marked danger draws its title in the danger colour.
const LIST_ROW_FILE = 'src/ui/ListRow.tsx';
const LIST_ROW_PARTS = [
  'accessibilityRole="button"',
  'accessibilityLabel={shown === null ? title : `${title}, ${shown}`}',
  '<Text importantForAccessibility="no" accessibilityElementsHidden',
  'minHeight: 48,',
  'color: danger ? theme.danger : theme.text',
];
const listRowProblems = (q) => LIST_ROW_PARTS.filter((part) => q.text(LIST_ROW_FILE).split(part).length !== 2).map((part) => `${LIST_ROW_FILE} does not hold once: ${part}`);
{
  const found = listRowProblems(appSource);
  check('the row component is one button labelled with its title and value, its chevron hidden from a screen reader, at least 48 dp high, its title in the danger colour when marked so', found.length === 0, found.join('; '));
  check('mutant caught (row): the row\'s label without its value', ...mutantCaught(appSource, [[LIST_ROW_FILE, 'accessibilityLabel={shown === null ? title : `${title}, ${shown}`}', 'accessibilityLabel={title}']],
    (t) => listRowProblems(t).some((m) => m.includes('accessibilityLabel'))));
}

// The places that take the plain scroll (the index, and the sub-screens without a text field) draw no text field,
// not even through a component they draw, so a field added to one of them later cannot escape the keyboard rule
// that the scroll of a place with fields keeps (keyboardShouldPersistTaps and automaticallyAdjustKeyboardInsets,
// ROOTS above; check-notes holds the six places with fields to it).
const FIELD_TAG = /<Text(Input|Field)\b/;
/** Where a function draws a text field, following the components it draws into the files they come from; null when it draws none. */
function fieldDrawnBy(q, rel, node, seen = new Set()) {
  const text = node.getText();
  if (FIELD_TAG.test(text)) return rel;
  for (const m of text.matchAll(/<([A-Z]\w*)\b/g)) {
    const imp = q.imports(rel).find((i) => i.local === m[1] && !i.typeOnly);
    const target = imp ? q.resolveModule(rel, imp.module) : rel;
    if (!target || target.startsWith('node_modules')) continue;
    const name = imp ? imp.imported : m[1];
    if (seen.has(`${target}#${name}`)) continue;
    seen.add(`${target}#${name}`);
    let def;
    try {
      def = q.findFunction(target, name);
    } catch {
      continue;
    }
    const hit = fieldDrawnBy(q, target, def.node, seen);
    if (hit) return `${m[1]} (${hit})`;
  }
  return null;
}
const PLAIN_PLACES = [COMPONENT, ...GROUPS.map(([, component]) => component).filter((c) => ROOTS[c] === SCROLL_PLAIN)];
function plainFieldProblems(q) {
  const problems = [];
  const all = screenParts(q, SCREEN);
  for (const component of PLAIN_PLACES) {
    const def = functionIn(q, all, component);
    const hit = fieldDrawnBy(q, def.rel, def.node);
    if (hit) problems.push(`${component} takes the plain scroll and draws a text field: ${hit}`);
  }
  // The finder itself: it finds the fields the Networks sub-screen draws through its sections.
  const networks = functionIn(q, all, 'SettingsNetworksScreen');
  if (!fieldDrawnBy(q, networks.rel, networks.node)) problems.push('the field finder finds no field in the Networks sub-screen');
  return problems;
}
{
  const found = plainFieldProblems(appSource);
  check(`the index and the sub-screens with the plain scroll (${PLAIN_PLACES.length - 1}) draw no text field, through any component they draw`, found.length === 0, found.join('; '));
  check('mutant caught (fields): a text field drawn by a sub-screen with the plain scroll (Language)', ...mutantCaught(appSource,
    [['src/screens/settings/SettingsLanguageScreen.tsx', '      <LanguageSection />\n', '      <LanguageSection />\n      <TextInput />\n']],
    (t) => plainFieldProblems(t).some((m) => m.startsWith('SettingsLanguageScreen'))));
  check('mutant caught (fields): a field drawn through a component of a section (the AA field in the Tokens section)', ...mutantCaught(appSource, [
    ['src/screens/settings/TokensSection.tsx', "import { styles } from './styles';\n", "import { styles } from './styles';\nimport { AaField } from './fields';\n"],
    ['src/screens/settings/TokensSection.tsx', '      <View style={styles.section}>\n', '      <View style={styles.section}>\n        <AaField label="x" value="" onChangeText={() => undefined} />\n'],
  ], (t) => plainFieldProblems(t).some((m) => m.startsWith('SettingsTokensScreen'))));
}

console.log(`\ncheck-settings-split: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
