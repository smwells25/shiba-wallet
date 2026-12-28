// Entirely OFFLINE: the Settings screen was split into section components
// (src/screens/settings/<Name>Section.tsx and a few shared files), and the
// route component src/screens/SettingsScreen.tsx draws them in its one
// scroll. The split is meant to be a move and nothing else: nothing a user
// sees or hears changes. This suite shows it against a record of the screen
// taken before the move (fixtures/settings-split-before.json), asked over
// every part of the screen (screen-parts.mjs).
//
// Settings may become an index of sub-screens: each a route of its own,
// written under src/screens/settings/, that draws some of the sections (the
// sub-screens of screen-parts.mjs). The PLACES that draw sections are the
// route component's scroll and the element each sub-screen returns; today the
// scroll is the only place. Rules 1', 7, 7', 7'' and 8 are asked over the
// places, so they hold for an index as for the one scroll; rule 1 pins the
// one scroll and is marked as wiring, which a rebuild of the screen may drop.
//
//   1. (wiring) the scroll: the root ScrollView's children, with each NEW
//      section component's element replaced by the JSX that section returns,
//      are the children of the scroll before, one for one, in the same order
//      and with the same attributes and children (as source text);
//   1'. every child of the scroll before is drawn exactly once by the places
//      together, a new section's element read as the JSX it returns: none is
//      lost, none is drawn twice, in one place or in two, and none changed;
//   2. every other JSX element of the screen (in the rows, the PIN section,
//      the custom networks section and the rest) exists once, in the function
//      of the same name, with the same text;
//   3. every named function and handler that existed before has its text from
//      before, and the route component's statements before its return are
//      the same: nothing was renamed, so no name differs;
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
//      value) is still written, as often as before; only import paths differ;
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
// The differences the suite allows, and nothing else:
//
//   - spacing and line breaks (each run of white space is read as one space);
//   - import declarations (a moved file imports from its new folder);
//   - `export` in front of a function that moved to a file of its own;
//   - the new section components themselves (their element in the scroll,
//     the parameter list, the type of their props, `const theme =
//     useTheme();` and `const { … } = useI18n();` before their return);
//   - a string that is a type (the route name in the type of the screen's
//     navigation prop, which a section's props now name as well);
//   - a section that was drawn under a condition in the scroll returns that
//     same conditional expression (`{c ? <View>…</View> : null}`) and is drawn
//     without one;
//   - where code stands: in which file, and where in a file;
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
// Each rule is shown to catch a planted mutant. A mutant that cannot be built
// (its anchor is gone) is a FAIL line, never a silent pass. The rules over
// places are also asked of a made-up index, built in memory from today's tree
// with two sections moved into a sub-screen: they must pass for it, and fail
// for a section drawn in two sub-screens, a section in none, a sub-screen that
// cannot be opened or is no route, and a prop from another source there.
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

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { check, failed, passed } from './harness.mjs';
import { appSource, createSourceQuery } from './source-query.mjs';
import { functionIn, mutantCaught, readScreen, removed, screenParts, subScreens, subScreensReached } from './screen-parts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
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
  ['src/screens/SettingsScreen.tsx', "// The protect message, extended when imported keys move too.\n    Alert.alert(t('settings.protect.title'), ",
    '// PROTECT_CONFIRM_MESSAGE, extended when imported keys move too.\n    Alert.alert(localize(PROTECT_CONFIRM_TITLE), ', 'PROTECT_CONFIRM_TITLE',
    // onProtect is handed to PhraseProtectionSection, and the props rule reads where each name it reads came from.
    "import { PROTECT_CONFIRM_TITLE } from '../wallet/phrase-protection-copy';"],
];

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
  ['src/screens/SettingsScreen.tsx', "requireLocalAuth(t('prompt.phrase.reveal'), { kind: 'phrase' })", "requireLocalAuth('Reveal recovery phrase', { kind: 'phrase' })", 'Reveal recovery phrase'],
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
 * The state several places share: the name the screen declares, and the
 * sections it must be handed to. The screen's own handlers that read or write
 * the same state (the wipe step and the reveal for `revealed`, the wipe
 * dialog for appPinOn, settingsLockKind and importedNames, the scroll to a
 * section for onSectionLayout) stay in the screen, where the other rules of
 * this suite and check-wipe-check.mjs read them.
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
  ['evmChain', ['TokensSection', 'DeveloperSection']],
  ['testNetwork', ['DeveloperSection']],
  ['setTestNetwork', ['DeveloperSection']],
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
      drawn.push({ place: place.name, text });
      if (place.root === scroll) scrollChildren.push(text);
      // A component of the app (a function of the parts, or imported from a file of the app) drawn here.
      if (tag && /^[A-Z][A-Za-z0-9]*$/.test(tag)) {
        const imported = q.imports(place.rel).find((i) => i.local === tag && !i.typeOnly);
        if ((keys.get(tag) ?? []).length > 0 || (imported && q.resolveModule(place.rel, imported.module) !== null)) components.push({ tag, element: child, place });
      }
    }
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
  for (const [key, list] of keys) {
    if (list.length > 1) duplicates.push(`${key} (${list.length} times)`);
    if (key === COMPONENT || sections.has(key.split('/')[0])) continue;
    functions[key] = functionText(list[0].node);
  }
  const body = functionNode(component.node).body;
  const statements = body.statements.slice(0, -1).map((s) => norm(s.getText()));
  const styles = {};
  const styleProblems = [];
  let sheets = 0;
  const strings = [];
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
      if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !ts.isLiteralTypeNode(n.parent)) strings.push(n.text);
      if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
        const key = n.propertyName ? n.propertyName.getText() : n.name.getText();
        const decl = n.parent.parent;
        if (key === 'wipe' && ts.isVariableDeclaration(decl) && decl.initializer && decl.initializer.getText() === 'useWallet()') wipeTakers += 1;
      }
      return true;
    });
  }
  strings.sort();
  return { parts, scroll, places, scrollChildren, drawn, components, sections, sectionUses, jsx, functions, duplicates, statements, styles, styleProblems, sheets, strings, wipeTakers };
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

/** The rules problemsOf answers, in the order the suite reports them. */
const RULE_KEYS = ['scroll', 'drawn', 'jsx', 'functions', 'statements', 'styles', 'strings', 'wipe', 'sections', 'props', 'places', 'couplings', 'moves'];

/** Problems with each rule, by rule (RULE_KEYS). `sectionsBefore` is the record of the components the places draw and the sources of their props. */
function problemsOf(q, before, list = TYPE_SCALE_LIST, scale = SCALE, moves = STRING_TABLE_MOVES, record = WALLET_WORDS_RECORD, language = LANGUAGE, sectionsBefore = SECTIONS_BEFORE, promptMoves = DEVICE_PROMPT_MOVES) {
  let r;
  let moved;
  let prompted;
  try {
    moved = movesWrittenBack(q, before, moves, record, language);
    prompted = promptMovesWrittenBack(moved.q, before, promptMoves, language);
    r = readTree(prompted.q, before, list, scale);
  } catch (e) {
    const all = `the tree could not be read: ${e && e.message}`;
    return Object.fromEntries(RULE_KEYS.map((k) => [k, [all]]));
  }
  const p = Object.fromEntries(RULE_KEYS.map((k) => [k, []]));
  p.moves.push(...moved.problems, ...prompted.problems);
  // 1. The one scroll, as it is today (wiring: an index of sub-screens draws the sections elsewhere).
  if (r.scrollChildren.length !== before.scroll.length) p.scroll.push(`the scroll draws ${r.scrollChildren.length} children, not ${before.scroll.length}`);
  for (let i = 0; i < Math.max(r.scrollChildren.length, before.scroll.length); i++) {
    if (r.scrollChildren[i] !== before.scroll[i]) {
      p.scroll.push(`child ${i + 1} differs: now ${String(r.scrollChildren[i]).slice(0, 120)}, before ${String(before.scroll[i]).slice(0, 120)}`);
      break;
    }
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
  // 3. Functions and handlers.
  for (const [key, text] of Object.entries(before.functions)) {
    if (!(key in r.functions)) p.functions.push(`${key} is gone`);
    else if (r.functions[key] !== text) p.functions.push(`${key} changed`);
  }
  for (const key of Object.keys(r.functions)) if (!(key in before.functions)) p.functions.push(`${key} is new and is not a section component drawn in the scroll`);
  p.functions.push(...r.duplicates.map((d) => `defined more than once: ${d}`));
  if (!same(r.statements, before.statements)) p.statements.push(...listDiff('statement', before.statements, r.statements), ...(listDiff('s', before.statements, r.statements).length === 0 ? ['the statements are in another order'] : []));
  // 4. Styles.
  if (r.sheets !== 1) p.styles.push(`${r.sheets} StyleSheet.create calls in the parts (one expected)`);
  p.styles.push(...r.styleProblems);
  for (const [name, text] of Object.entries(before.styles)) {
    if (!(name in r.styles)) p.styles.push(`style ${name} is gone`);
    else if (r.styles[name] !== text) p.styles.push(`style ${name} changed: ${r.styles[name]}`);
  }
  for (const name of Object.keys(r.styles)) if (!(name in before.styles)) p.styles.push(`style ${name} is new`);
  // 5. Strings.
  p.strings.push(...listDiff('string', before.strings, r.strings));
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
  scroll: 'wiring: the one scroll draws the same children in the same order, each new section\'s JSX standing where its element is',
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
const scrollOf = (t) => readTree(t, before).scroll;
const scrollElement = (t, tag) => scrollOf(t).children.find((c) => (ts.isJsxSelfClosingElement(c) ? c : ts.isJsxElement(c) ? c.openingElement : { tagName: { getText: () => '' } }).tagName.getText() === tag);
const caughtBy = (rule) => (t) => problemsOf(t, before)[rule].length > 0;
const firstChildElement = (e) => (ts.isJsxElement(e) ? e.children.filter((c) => isJsx(c)) : []);
const MUTANTS = [
  ['an element dropped from a section (Backup\'s first element)', 'scroll', [{ node: (t) => firstChildElement(returned(t, 'BackupSection'))[0], to: removed, what: "Backup's first element" }]],
  ['an element dropped from a row (EndpointRow)', 'jsx', [{
    node: (t) => {
      const e = returnedExpression(sectionFn(t, 'EndpointRow'));
      return firstChildElement(e)[0];
    },
    to: removed, what: "EndpointRow's first element",
  }]],
  ['two sections swapped in the scroll (Prices and Network endpoints)', 'scroll', [
    { node: (t) => scrollElement(t, 'PricesSection'), to: (_old, _n) => '<NetworkEndpointsSection onSectionLayout={onSectionLayout} endpoints={endpoints} accounts={accounts} reloadEndpoints={reloadEndpoints} />', what: 'the Prices element' },
    { node: (t) => scrollElement(t, 'NetworkEndpointsSection'), to: '<PricesSection showFiat={showFiat} setShowFiat={setShowFiat} priceConfig={priceConfig} reloadPriceConfig={reloadPriceConfig} />', what: 'the Network endpoints element' },
  ]],
  ['an attribute changed (the wipe button no longer drawn as destructive)', 'scroll', [{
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
  ['a section drawn under a condition it was not under (Prices)', 'scroll', [{ node: (t) => scrollElement(t, 'PricesSection'), to: (old) => `{showFiat ? ${old} : null}`, what: 'the Prices element' }]],
  ['a section drawn twice', 'scroll', [{ node: (t) => scrollElement(t, 'SwapsSection'), to: (old) => `${old}\n      ${old}`, what: 'the Swaps element' }]],
  ['a handler\'s body changed (the wipe step no longer hides the revealed phrase)', 'functions', [{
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
    node: (t) => scrollElement(t, 'ReadinessSection').attributes.properties[0].initializer,
    to: '{protectionView}', what: "Readiness's phraseState",
  }]],
];
for (const [name, rule, edits] of MUTANTS) check(`mutant caught (${rule}): ${name}`, ...mutantCaught(appSource, edits, caughtBy(rule)));

// The rules over places (drawn, sections, props): each mutant must make the named rule report the problem the
// pattern describes. They are the mutations the scroll's wiring rule caught that an index of sub-screens must
// still catch, and the props handed from another source, which no rule caught by name before.
const ROUTE_FILE = 'src/screens/SettingsScreen.tsx';
const element = (t, tag) => {
  const e = scrollElement(t, tag);
  return e ?? null;
};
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
  ['a section drawn twice (Swaps)', 'drawn', /2 draws of child 27 of the scroll before \("Swaps"\) \(in SettingsScreen, SettingsScreen\), not 1/,
    [{ node: (t) => element(t, 'SwapsSection'), to: (old) => `${old}\n      ${old}`, what: 'the Swaps element' }]],
  ['…the same, seen by the sections rule', 'sections', /SwapsSection is drawn by 2 places' children \(SettingsScreen, SettingsScreen\), not by one/,
    [{ node: (t) => element(t, 'SwapsSection'), to: (old) => `${old}\n      ${old}`, what: 'the Swaps element' }]],
  ['a component that is not a new section drawn twice (the app lock section)', 'sections', /AppPinSection is drawn by 2 places' children/,
    [{ node: (t) => element(t, 'AppPinSection'), to: (old) => `${old}\n      ${old}`, what: 'the app lock element' }]],
  ['the line under the sections drawn twice (the non-custodial line)', 'drawn', /2 draws of child 30 of the scroll before \(<Text style=\{\[styles\.about/,
    [[ROUTE_FILE, '      <Text style={[styles.about, { color: theme.textMuted }]}>', '      <Text style={[styles.about, { color: theme.textMuted }]}>\n        <T>Shiba Wallet is non-custodial: keys are generated, stored and used\n        only on this device.</T>\n      </Text>\n      <Text style={[styles.about, { color: theme.textMuted }]}>']]],
  ['a section drawn under a condition (Prices)', 'drawn', /no place draws child 9 of the scroll before \("Prices"\), not 1/,
    [{ node: (t) => element(t, 'PricesSection'), to: (old) => `{showFiat ? ${old} : null}`, what: 'the Prices element' }]],
  ['…the same, seen by the sections rule', 'sections', /PricesSection has 1 elements in the parts, 1 of them not a plain child of a place/,
    [{ node: (t) => element(t, 'PricesSection'), to: (old) => `{showFiat ? ${old} : null}`, what: 'the Prices element' }]],
  ['a section drawn inside another element of the scroll (Swaps in a View)', 'sections', /SwapsSection has 1 elements in the parts, 1 of them not a plain child of a place/,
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
    [[ROUTE_FILE, "  const evmEndpoints = endpoints.filter((e) => e.network.kind === 'evm-jsonrpc');", '  const evmEndpoints = endpoints;']]],
  ['the revealed phrase\'s state started from another value', 'props', /BackupSection\.revealed comes from other sources: source missing: revealed = useState<string \| null>\(null\)\[0\]/,
    [[ROUTE_FILE, '  const [revealed, setRevealed] = useState<string | null>(null);', "  const [revealed, setRevealed] = useState<string | null>('');"]]],
  ['a handler changed under the same name (the reveal without its device check)', 'props', /BackupSection\.onReveal comes from other sources/,
    [[ROUTE_FILE, "            const auth = await requireLocalAuth(t('prompt.phrase.reveal'), { kind: 'phrase' });\n", "            const auth = { ok: true, message: '' };\n"]]],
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
      const e = scrollElement(t, readers[0]);
      const opening = ts.isJsxSelfClosingElement(e) ? e : e.openingElement;
      return opening.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === state);
    },
    to: '', what: `the ${state} attribute of ${readers[0]}`,
  }], caughtBy('couplings')));
}

// ---------------------------------------------------------------------------
// A made-up index: the rules over places on a tree in which two sections sit
// in a sub-screen of their own
// ---------------------------------------------------------------------------
//
// The tree is today's with three files changed in memory (nothing is written):
// Prices and Swaps leave the route's scroll for a sub-screen in
// src/screens/settings/, which App.tsx registers as a route and the scroll
// opens with a row. The sub-screen declares what it hands the two sections
// exactly as the route does. The rules over places must hold for it, and must
// fail when a section is drawn in two sub-screens, a section is in none, a
// sub-screen cannot be opened, a sub-screen is not a route, or a prop comes
// from another source there. The rules that still read the one scroll are
// printed with what they report, for the builder of the index.

console.log('check-settings-split: a made-up index of sub-screens (in memory)');
const PRICES_ELEMENT = '      <PricesSection\n        showFiat={showFiat}\n        setShowFiat={setShowFiat}\n        priceConfig={priceConfig}\n        reloadPriceConfig={reloadPriceConfig}\n      />\n';
const SWAPS_ELEMENT = '      <SwapsSection\n        swapConfig={swapConfig}\n        accounts={accounts}\n        reloadSwapConfig={reloadSwapConfig}\n      />\n';
const SUB_RANGE = { prices: PRICES_ELEMENT, swaps: SWAPS_ELEMENT };
/** The text of a sub-screen of Settings that draws the given sections, declaring their state as the route does. */
function subScreenText(component, route, { draw = ['prices', 'swaps'], accounts = '  const { accounts } = useWallet();\n' } = {}) {
  return `import React, { useCallback, useEffect, useState } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ScrollView } from '../../components/ScrollView';
import type { RootStackParamList } from '../../navigation';
import { screenStyle } from '../../components';
import { useTheme } from '../../theme';
import { useWallet } from '../../wallet/WalletContext';
import { usePrefs } from '../../wallet/PrefsContext';
import { getSwapConfig, type SwapConfig } from '../../wallet/swap';
import { getPriceConfig, type PriceConfig } from '../../wallet/prices';
import { PricesSection } from './PricesSection';
import { SwapsSection } from './SwapsSection';
import { styles } from './styles';

type Props = NativeStackScreenProps<RootStackParamList, '${route}'>;

export function ${component}({ navigation }: Props) {
  const theme = useTheme();
${accounts}  const { showFiat, setShowFiat } = usePrefs();
  const [swapConfig, setSwapConfigState] = useState<SwapConfig | null>(null);
  const reloadSwapConfig = useCallback(() => {
    getSwapConfig().then(setSwapConfigState, () => setSwapConfigState(null));
  }, []);
  useEffect(reloadSwapConfig, [reloadSwapConfig]);
  const [priceConfig, setPriceConfigState] = useState<PriceConfig | null>(null);
  const reloadPriceConfig = useCallback(() => {
    getPriceConfig().then(setPriceConfigState, () => setPriceConfigState(null));
  }, []);
  useEffect(reloadPriceConfig, [reloadPriceConfig]);
  void navigation;

  return (
    <ScrollView style={screenStyle(theme)} contentContainerStyle={styles.content}>
${draw.map((k) => SUB_RANGE[k]).join('')}    </ScrollView>
  );
}
`;
}
const SUB_FILE = 'src/screens/settings/PricesSwapsScreen.tsx';
const MORE_FILE = 'src/screens/settings/MoreScreen.tsx';
const ROW = (route) => `      <ListRow title="${route}" onPress={() => navigation.navigate('${route}')} />\n`;
const SETTINGS_ROUTE_LINE = '            <Stack.Screen name="Settings" component={SettingsScreen} />\n';
/** The overlay of the made-up index; each option changes it in one way. */
function madeUpIndex({ rows = [ROW('SettingsPricesSwaps')], registered = ['SettingsPricesSwaps'], sub = subScreenText('SettingsPricesSwapsScreen', 'SettingsPricesSwaps'), more = null } = {}) {
  const route = appSource.text(ROUTE_FILE);
  const app = appSource.text('App.tsx');
  const once = (text, from, rel) => {
    if (text.split(from).length !== 2) throw new Error(`the made-up index could not be built: ${JSON.stringify(from.slice(0, 60))} is not found once in ${rel}`);
    return text;
  };
  once(route, PRICES_ELEMENT, ROUTE_FILE);
  once(route, SWAPS_ELEMENT, ROUTE_FILE);
  once(app, SETTINGS_ROUTE_LINE, 'App.tsx');
  const overlay = {
    [ROUTE_FILE]: route.replace(PRICES_ELEMENT, rows.join('')).replace(`\n${SWAPS_ELEMENT}`, ''),
    'App.tsx': `import { SettingsPricesSwapsScreen } from './src/screens/settings/PricesSwapsScreen';\nimport { SettingsMoreScreen } from './src/screens/settings/MoreScreen';\n${app}`
      .replace(SETTINGS_ROUTE_LINE, `${SETTINGS_ROUTE_LINE}${registered.map((r) => `            <Stack.Screen name="${r}" component={${r}Screen} />\n`).join('')}`),
    [SUB_FILE]: sub,
  };
  if (more !== null) overlay[MORE_FILE] = more;
  return appSource.withOverlay(overlay);
}
const PLACE_RULES = ['drawn', 'sections', 'props', 'places', 'couplings', 'wipe', 'moves'];
const placeProblems = (t) => {
  const all = problemsOf(t, before);
  return Object.fromEntries(PLACE_RULES.map((k) => [k, all[k]]));
};
{
  let index;
  let found;
  try {
    index = madeUpIndex();
    found = placeProblems(index);
  } catch (e) {
    found = { error: [String(e && e.message)] };
  }
  const bad = Object.entries(found).filter(([, list]) => list.length > 0);
  check('the made-up index (Prices and Swaps in a sub-screen of their own, opened from the scroll) passes every rule over places: drawn, sections, props, places, couplings, wipe, moves',
    bad.length === 0, JSON.stringify(bad).slice(0, 600));
  let subs = [];
  let reading = '';
  try {
    subs = subScreens(index, SCREEN);
    reading = readScreen(index, SCREEN, ROOT);
  } catch (e) {
    reading = `threw: ${e && e.message}`;
  }
  check('…its sub-screen is seen as one (screen-parts.mjs subScreens), and readScreen reads the two sections where the sub-screen draws them',
    subs.length === 1 && subs[0].route === 'SettingsPricesSwaps' && subs[0].rel === SUB_FILE &&
      reading.indexOf('export function SettingsPricesSwapsScreen') >= 0 && reading.indexOf('<SwapsSection', reading.indexOf('export function SettingsPricesSwapsScreen')) > 0 &&
      reading.indexOf('accessibilityRole="header"', reading.indexOf('<SwapsSection', reading.indexOf('export function SettingsPricesSwapsScreen'))) > 0,
    `${JSON.stringify(subs)} ${reading.slice(0, 80)}`);
  // What the rules that still read the one scroll report on it: the builder of the index converts or drops each.
  if (index) {
    const all = problemsOf(index, before);
    const left = Object.keys(all).filter((k) => !PLACE_RULES.includes(k) && all[k].length > 0);
    console.log(`  note: the rules not yet over places that the made-up index fails: ${left.map((k) => `${k} (${all[k].length}: ${all[k][0].slice(0, 90)})`).join('; ')}`);
  }
}
/** A variant of the made-up index must make the named rule report the problem the pattern describes. */
const indexVariant = (name, rule, pattern, options) => {
  let found;
  try {
    found = placeProblems(madeUpIndex(options))[rule];
  } catch (e) {
    check(`made-up index, caught (${rule}): ${name}`, false, `the variant could not be built or the rule threw: ${e && e.message}`);
    return;
  }
  check(`made-up index, caught (${rule}): ${name}`, found.some((m) => pattern.test(m)), `expected ${pattern}; found ${JSON.stringify(found.slice(0, 3))}`);
};
const twoSubs = {
  rows: [ROW('SettingsPricesSwaps'), ROW('SettingsMore')],
  registered: ['SettingsPricesSwaps', 'SettingsMore'],
  more: subScreenText('SettingsMoreScreen', 'SettingsMore', { draw: ['prices'] }),
};
indexVariant('a section drawn in two sub-screens (Prices)', 'drawn', /2 draws of child 9 of the scroll before \("Prices"\) \(in SettingsPricesSwapsScreen, SettingsMoreScreen\), not 1/, twoSubs);
indexVariant('…the same, seen by the sections rule', 'sections', /PricesSection is drawn by 2 places' children \(SettingsPricesSwapsScreen, SettingsMoreScreen\), not by one/, twoSubs);
const noSwaps = { sub: subScreenText('SettingsPricesSwapsScreen', 'SettingsPricesSwaps', { draw: ['prices'] }) };
indexVariant('a section in no place (Swaps left out of the sub-screen)', 'drawn', /no place draws child 27 of the scroll before \("Swaps"\), not 1/, noSwaps);
indexVariant('…the same, seen by the sections rule', 'sections', /SwapsSection is drawn by 0 places' children, not by one/, noSwaps);
indexVariant('a sub-screen that cannot be opened (no row opens it)', 'places', /the sub-screen SettingsPricesSwaps cannot be opened from Settings/, { rows: [] });
indexVariant('a sub-screen opened only through a variable is not followed (the index names each route in a navigate call)', 'places', /the sub-screen SettingsPricesSwaps cannot be opened from Settings/,
  { rows: ["      <ListRow title=\"Prices and swaps\" onPress={() => navigation.navigate(GROUPS[0].route as never)} />\n"] });
indexVariant('a sub-screen that is no route (App.tsx does not register it), so its sections are in no place', 'drawn', /no place draws child 9 of the scroll before \("Prices"\), not 1/, { registered: [] });
indexVariant('a prop from another source in the sub-screen (Swaps handed every account, not the wallet\'s accounts)', 'props', /SwapsSection\.accounts comes from other sources: source missing: accounts = useWallet\(\)\.accounts/,
  { sub: subScreenText('SettingsPricesSwapsScreen', 'SettingsPricesSwaps', { accounts: '  const { accountList: accounts } = useWallet();\n' }) });

console.log(`\ncheck-settings-split: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
