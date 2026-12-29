// Entirely OFFLINE: rules of wording held over the whole string table
// (src/i18n/en.ts and src/i18n/es.ts), each in its own function that reads
// two tables, so that every rule is also shown to catch a planted change in
// a copy of the tables; and the list of every place the product's name is
// written (rule 4), read from the app's source files and shown to catch a
// planted change in a copy of their texts.
//
//   1. A Spanish sentence that quotes the name of something the app shows
//      (a list, a button) quotes the Spanish name the app shows, taken from
//      the entry that names it. The places that quote one are listed in
//      QUOTED_NAMES with the entry of each name and how many times it is
//      quoted; each quote must be that entry's Spanish text exactly. Beside
//      the list, no Spanish entry may quote (in «», “” or "") a text that is
//      an English entry whose Spanish differs, except the quotes listed in
//      ENGLISH_QUOTE_ALLOWED with the reason each stays English. The Spanish
//      table never says «frase semilla»: the phrase is «frase de
//      recuperación» in every entry.
//   2. A title (an entry whose id ends in ".title" or "Title") does not end
//      with a full stop, in either language, except the titles listed in
//      FULL_STOP_KEPT with the reason each keeps it; each listed title must
//      still end with one, so the list cannot outlive its reason.
//   3. Spanish contracts "de el" to "del" and "a el" to "al": no Spanish
//      entry holds "de el" or "a el", and neither does the session key's
//      holder line ('sessions.grant.keyHeldBy') joined with any of the
//      holder entries ('sessions.holder.*').
//   5. A Spanish sentence that names a control or a screen without quotation
//      marks does not name it in English. After a Spanish noun for a control
//      or a screen (CONTROL_NOUNS: botón, pestaña, pantalla and the others),
//      a capitalised phrase may not begin with the English text of an entry
//      whose Spanish differs (a name the app shows translated). A name in
//      quotation marks is rule 1's.
//   4. Where the product's name is written. The name ("Shiba Wallet", and
//      "Shiba" in the name of the app's own navigation-bar module) is
//      written in a known set of places, listed in NAME_PLACES by file and
//      by what each place is: the string table's entries in both languages,
//      the English sentences and titles outside the tables, the places that
//      are not wording (what other software reads: the passkey relying
//      party's name, the browser provider's EIP-6963 name and its
//      isShibaWallet flag, WalletConnect's metadata name), the native
//      module's name, and app.json's name and permission texts. Every string
//      literal, template part and JSX text of App.tsx and of every file under
//      src that holds the name, and every string of app.json that holds it,
//      must be a listed place, and every listed place must still hold it, so
//      that a new place fails a named line and a rename of the product is a
//      known set. Comments are not read; lower-case identifiers (the
//      @shiba-wallet packages, the shiba-wallet/… payload types,
//      window.__shibaWalletProvider) are not the display name and are not
//      read either.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-word-rules.mjs

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';
import { fill } from '../src/i18n/index.ts';
import { check, failed, passed } from './harness.mjs';

// ---------------------------------------------------------------------------
// 1. Quoted names in Spanish
// ---------------------------------------------------------------------------

/**
 * [entry, [the entry of the quoted name, the opening quote, the closing quote, how many times], ...]: every
 * Spanish entry that quotes the name of a list or a button the app shows.
 */
const QUOTED_NAMES = [
  ['broadcast.tx.unknown', [['pending.title', '«', '»', 1]]],
  ['broadcast.tx.unknownUnlisted', [['pending.title', '«', '»', 1]]],
  ['broadcast.userop.unknown', [['pending.title', '«', '»', 1], ['pending.userop.checkStatus', '«', '»', 1]]],
  ['broadcast.userop.unknownUnlisted', [['pending.title', '«', '»', 1]]],
  ['broadcast.handedOver', [['pending.title', '«', '»', 1]]],
  ['broadcast.tx.open', [['pending.title', '«', '»', 1]]],
  ['broadcast.tx.openUnlisted', [['pending.title', '«', '»', 1]]],
  ['broadcast.userop.open', [['pending.title', '«', '»', 1], ['pending.userop.checkStatus', '«', '»', 1]]],
  ['broadcast.userop.openUnlisted', [['pending.title', '«', '»', 1]]],
  ['insights.pending.none', [['pending.title', '«', '»', 1]]],
  ['insights.source.pending', [['pending.title', '«', '»', 1]]],
  ['insights.pending.summary', [['pending.title', '«', '»', 1]]],
  ['settings.apps.note', [['settings.connectedApps', '"', '"', 1], ['browser.manageConnections', '"', '"', 1]]],
  // The Multisig screen's title (App.tsx, tx('Multi-signature accounts'): the entry readiness.multisig.title).
  ['settings.multisig.listHint', [['readiness.multisig.title', '«', '»', 1]]],
  ['accounts.multisig.listHint', [['readiness.multisig.title', '«', '»', 1]]],
];

/** Quotes in a Spanish entry that stay English, each with its reason. */
const ENGLISH_QUOTE_ALLOWED = [
  // The recovery record names the role with the English word "heirs" as data; the sentence quotes that word.
  ['inherit.backupFromGuardians', '“heirs”'],
];

const QUOTE = /«([^»]+)»|“([^”]+)”|"([^"]+)"/g;
const count = (text, part) => text.split(part).length - 1;

function quotedNameProblems(EN, ES) {
  const out = [];
  for (const [id, names] of QUOTED_NAMES) {
    const text = ES[id];
    if (typeof text !== 'string') { out.push(`${id}: no Spanish entry`); continue; }
    for (const [nameId, open, close, times] of names) {
      const want = `${open}${ES[nameId]}${close}`;
      if (count(text, want) !== times) out.push(`${id}: quotes ${want} ${count(text, want)} times, not ${times}`);
      const english = `${open}${EN[nameId]}${close}`;
      if (EN[nameId] !== ES[nameId] && text.includes(english)) out.push(`${id}: quotes the English name ${english}`);
    }
  }
  return out;
}

function englishQuoteProblems(EN, ES) {
  const english = new Map();
  for (const [id, text] of Object.entries(EN)) if (ES[id] !== undefined && ES[id] !== text) english.set(text.trim().toLowerCase(), id);
  const out = [];
  for (const [id, text] of Object.entries(ES)) {
    for (const m of text.matchAll(QUOTE)) {
      const inner = (m[1] ?? m[2] ?? m[3]).trim().toLowerCase();
      const nameId = english.get(inner);
      if (nameId === undefined) continue;
      if (ENGLISH_QUOTE_ALLOWED.some(([a, q]) => a === id && q === m[0])) continue;
      out.push(`${id}: quotes ${m[0]}, the English of ${nameId} (Spanish: ${JSON.stringify(ES[nameId])})`);
    }
  }
  return out;
}

function allowedQuoteProblems(ES) {
  return ENGLISH_QUOTE_ALLOWED.filter(([id, q]) => typeof ES[id] !== 'string' || !ES[id].includes(q)).map(([id, q]) => `${id} no longer quotes ${q}: drop it from the list`);
}

const seedPhraseProblems = (ES) => Object.entries(ES).filter(([, text]) => /frase semilla/i.test(text)).map(([id]) => `${id} says «frase semilla»`);

// ---------------------------------------------------------------------------
// 5. Names of controls and screens written without quotation marks
// ---------------------------------------------------------------------------

/**
 * The Spanish nouns for a control or a screen after which a sentence writes
 * the control's or the screen's name (in the singular and the plural). A
 * fixed list of words of the language, not of names.
 */
const CONTROL_NOUNS = ['botón', 'botones', 'pestaña', 'pestañas', 'interruptor', 'opción', 'enlace', 'pantalla', 'sección', 'menú', 'casilla', 'tarjeta', 'campo'];
const NOUN_SOURCE = CONTROL_NOUNS.map((n) => `[${n[0]}${n[0].toUpperCase()}]${n.slice(1)}`).join('|');
/** A noun of CONTROL_NOUNS, then a space and a phrase that begins with a capital letter, up to the next punctuation. */
const AFTER_NOUN = new RegExp(`(?:^|[^\\p{L}])(${NOUN_SOURCE}) (\\p{Lu}[^.,;:()"“”«»]*)`, 'gu');

function unquotedNameProblems(EN, ES) {
  // The names the app shows translated: English entries without a placeholder,
  // short, beginning with a capital letter, whose Spanish differs.
  const names = new Map();
  for (const [id, text] of Object.entries(EN)) {
    if (/[{}]/.test(text) || text.length > 40 || !/^\p{Lu}/u.test(text)) continue;
    if (typeof ES[id] !== 'string' || ES[id] === text || names.has(text)) continue;
    names.set(text, id);
  }
  const out = [];
  for (const [id, text] of Object.entries(ES)) {
    for (const m of text.matchAll(AFTER_NOUN)) {
      for (const [name, nameId] of names) {
        if (m[2] === name || m[2].startsWith(`${name} `)) out.push(`${id}: "${m[1]} ${m[2].trim()}" names ${JSON.stringify(name)}, the English of ${nameId} (Spanish: ${JSON.stringify(ES[nameId])})`);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. Titles without a full stop
// ---------------------------------------------------------------------------

/**
 * Titles that keep their full stop, each with its reason. When the delivery or the retry of a Bridge step fails,
 * the described error is shown as one line, the title and the sentence joined by a space
 * (screens/bridge/useBridgeFlow.ts, the send of bindRecordStepActions); the four broadcast titles can be that
 * title, and without their full stop they would run into the sentence. They lose it when that line joins the two
 * as the other screens do.
 */
const FULL_STOP_KEPT = ['broadcast.unknown.title', 'broadcast.handedOver.title', 'broadcast.open.title', 'broadcast.nonceUsed.title'];

const isTitle = (id) => id.endsWith('.title') || id.endsWith('Title');

function titleProblems(EN, ES) {
  const out = [];
  for (const [lang, table] of [['en', EN], ['es', ES]]) {
    for (const [id, text] of Object.entries(table)) {
      if (!isTitle(id)) continue;
      const kept = FULL_STOP_KEPT.includes(id);
      if (!kept && /\.$/.test(text) && !/\.\.\.$/.test(text)) out.push(`${lang} ${id} ends with a full stop: ${JSON.stringify(text)}`);
      if (kept && !/\.$/.test(text)) out.push(`${lang} ${id} is listed as keeping its full stop but has none: drop it from the list`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 3. "de el" and "a el" in Spanish
// ---------------------------------------------------------------------------

const UNCONTRACTED = /(^|[^\p{L}])(de|a) el(?=[^\p{L}]|$)/iu;

function contractionProblems(ES) {
  const out = Object.entries(ES).filter(([, text]) => UNCONTRACTED.test(text)).map(([id, text]) => `${id}: ${JSON.stringify(text.match(UNCONTRACTED)[0].trim())}`);
  for (const holder of Object.keys(ES).filter((id) => id.startsWith('sessions.holder.'))) {
    const line = fill(ES['sessions.grant.keyHeldBy'], { holder: ES[holder] });
    if (UNCONTRACTED.test(line)) out.push(`sessions.grant.keyHeldBy with ${holder}: ${JSON.stringify(line)}`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 4. Where the product's name is written
// ---------------------------------------------------------------------------

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const NAME = /Shiba/;

/** The entries that hold the name, each in both tables. */
const NAME_ENTRIES = [
  'lock.title', 'settings.reveal.warning', 'settings.reveal.warningImported', 'settings.about', 'settings.notifications.denied',
  'coldAa.formatNote', 'multisig.import.notRecord', 'multisig.request.notRequest', 'multisig.qr.damaged', 'multisig.file.chooseJson',
  'settings.navBar.unavailable', 'import.warning', 'importedKey.reveal.warning', 'coldSign.format', 'prompt.lock.unlock',
  'prompt.wallet.loadAccounts',
];

/**
 * Every other place: [file, the declaration or property that holds it ('' when none), a part of its text, what
 * kind of place, what it is]. Kinds: 'shown' (a title or sentence outside the tables, shown on a screen, in a
 * dialog, in an error or in a text the wallet hands to someone else), 'not wording' (read by other software),
 * 'module' (the name of the app's own native module), 'app config' (app.json).
 */
const NAME_PLACES = [
  ['App.tsx', 'title', 'Shiba Wallet', 'shown', 'the Home screen\'s header title'],
  ['src/screens/WelcomeScreen.tsx', '', 'Shiba Wallet', 'shown', 'the Welcome screen\'s title'],
  ['src/components/LockGate.tsx', '', 'Shiba Wallet is locked', 'shown', 'the lock screen\'s title (the English of lock.title)'],
  ['src/screens/SettingsScreen.tsx', '', 'Shiba Wallet is non-custodial', 'shown', 'Settings\' About line (the English of settings.about)'],
  ['src/screens/ImportScreen.tsx', '', 'Only enter a recovery phrase on a device you trust. Shiba Wallet', 'shown', 'the import warning (the English of import.warning)'],
  ['src/components/ImportedKeyReveal.tsx', '', 'Shiba Wallet support will never', 'shown', 'the imported key\'s reveal warning (the English of importedKey.reveal.warning)'],
  ['src/wallet/cold-aa.ts', 'COLD_AA_QR_DAMAGED', 'smart-account signing code', 'shown', 'a damaged smart-account signing QR code'],
  ['src/wallet/cold-signing.ts', 'COLD_SIGN_QR_DAMAGED', 'cold-signing code, but it is damaged', 'shown', 'a damaged cold-signing QR code'],
  ['src/wallet/cold-signing.ts', 'COLD_SIGN_NOT_A_REQUEST', 'cold-signing request', 'shown', 'a scanned text that is no cold-signing request'],
  ['src/wallet/cold-signing.ts', 'COLD_SIGN_NOT_A_SIGNATURE', 'cold-signing signature', 'shown', 'a scanned text that is no cold-signing signature'],
  ['src/wallet/deep-links.ts', 'DEEP_LINK_UNKNOWN_SENTENCE', 'does not open anything', 'shown', 'a link the app does not open'],
  ['src/wallet/multisig.ts', 'shareText', 'multi-signature account (contains no secrets)', 'shown', 'the shared multisig record\'s heading (English for every language)'],
  ['src/wallet/multisig.ts', 'shareText', 'A co-signer adds it in Shiba Wallet', 'shown', 'the shared multisig record\'s instruction'],
  ['src/wallet/multisig.ts', '', 'is not a Shiba Wallet multisig record.', 'shown', 'the error for a text that is no multisig record (the English of multisig.import.notRecord)'],
  ['src/wallet/multisig.ts', '', 'MULTISIG SIGNING REQUEST', 'shown', 'the shared signing request\'s heading'],
  ['src/wallet/multisig.ts', '', 'Approve a request (as a co-signer)', 'shown', 'the shared signing request\'s instruction'],
  ['src/wallet/multisig.ts', '', 'is not a Shiba Wallet multisig signing request.', 'shown', 'the error for a text that is no signing request (the English of multisig.request.notRequest)'],
  ['src/wallet/multisig.ts', '', 'multisig code, but it is damaged', 'shown', 'a damaged multisig QR code (the English of multisig.qr.damaged)'],
  ['src/wallet/multisig.ts', '', 'Choose a .json file exported by Shiba Wallet.', 'shown', 'a chosen file that is not a multisig record (the English of multisig.file.chooseJson)'],
  ['src/wallet/notes.ts', '[TEXT]', 'gains report', 'shown', 'the title of the gains report'],
  ['src/wallet/records-backup.ts', 'RECORDS_BACKUP_NOT_A_BACKUP', 'records backup', 'shown', 'a chosen file that is no records backup'],
  ['src/wallet/recovery.ts', 'shareText', 'recovery record (contains no secrets)', 'shown', 'the shared recovery record\'s heading'],
  ['src/wallet/recovery.ts', '', 'Choose a recovery record file', 'shown', 'a chosen file that is no recovery record'],
  ['src/wallet/recovery.ts', '', 'RECOVERY REQUEST', 'shown', 'the shared recovery request\'s heading'],
  ['src/wallet/recovery.ts', '', 'Approve a recovery (as a guardian)', 'shown', 'the shared recovery request\'s instruction'],
  ['src/wallet/recovery.ts', '', 'Paste a guardian’s approval', 'shown', 'a pasted text that is no guardian\'s approval'],
  ['src/config/passkey.ts', 'PASSKEY_RP_NAME', 'Shiba Wallet', 'not wording', 'the passkey relying party\'s display name, stored with every passkey the platform creates'],
  ['src/wallet/browser-provider-script.ts', 'EIP6963_NAME', 'Shiba Wallet', 'not wording', 'the name the in-app browser\'s provider announces to sites (EIP-6963)'],
  ['src/wallet/browser-provider-script.ts', '', 'isShibaWallet: true', 'not wording', 'the injected provider\'s isShibaWallet flag, which sites may test'],
  ['src/wallet/walletconnect.ts', 'name', 'Shiba Wallet', 'not wording', 'WalletConnect\'s metadata name, which connected apps show'],
  ['src/wallet/navigation-bar.ts', 'LOCAL_NAVIGATION_BAR_MODULE', 'ShibaNavigationBar', 'module', 'the name of the app\'s own native navigation-bar module'],
  ['src/wallet/navigation-bar.ts', 'NAVIGATION_BAR_UNAVAILABLE_LOG', 'ShibaNavigationBar', 'module', 'the log line when no navigation-bar module is found'],
  ['src/wallet/navigation-bar.ts', '', 'the ShibaNavigationBar module answered', 'module', 'the error when the module answers something else'],
  ['app.json', 'expo.name', 'Shiba Wallet', 'app config', 'the app\'s name (the launcher and the store)'],
  ['app.json', 'expo.plugins[expo-secure-store].faceIDPermission', 'uses Face ID', 'app config', 'the iOS Face ID permission text (secure store)'],
  ['app.json', 'expo.plugins[expo-local-authentication].faceIDPermission', 'uses Face ID', 'app config', 'the iOS Face ID permission text (local authentication)'],
  ['app.json', 'expo.plugins[expo-camera].cameraPermission', 'uses the camera', 'app config', 'the camera permission text'],
];

/** The files read: App.tsx, app.json and every .ts or .tsx file under src. */
function nameFiles() {
  const out = ['App.tsx', 'app.json'];
  (function walk(dir) {
    for (const n of readdirSync(join(APP, dir))) {
      const rel = `${dir}/${n}`;
      if (statSync(join(APP, rel)).isDirectory()) walk(rel);
      else if (/\.tsx?$/.test(n)) out.push(rel);
    }
  })('src');
  return out;
}

/** Every place of `text` (the file `rel`) that holds the name: { file, owner, text }. */
function namePlacesIn(rel, text) {
  if (!NAME.test(text)) return [];
  if (rel.endsWith('.json')) {
    const found = [];
    const walk = (v, path) => {
      if (typeof v === 'string') { if (NAME.test(v)) found.push({ file: rel, owner: path, text: v }); }
      else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${Array.isArray(x) && typeof x[0] === 'string' ? x[0] : i}]`));
      else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], path ? `${path}.${k}` : k);
    };
    walk(JSON.parse(text), '');
    // A plugin entry is [name, options]: its options are addressed by the plugin's name, not by [1].
    return found.map((f) => ({ ...f, owner: f.owner.replace(/\[([^\]]+)\]\[1\]/g, '[$1]') }));
  }
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const visit = (n) => {
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n)) && NAME.test(n.text)) {
      let owner = '';
      for (let p = n.parent; p; p = p.parent) {
        if ((ts.isPropertyAssignment(p) || ts.isVariableDeclaration(p)) && p.name !== n) { owner = p.name.getText(sf); break; }
        if (ts.isFunctionLike(p)) break;
      }
      found.push({ file: rel, owner, text: n.text });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

/** What differs between the places that hold the name in `files` (rel → text) and the lists. */
function nameProblems(files) {
  const found = Object.entries(files).flatMap(([rel, text]) => namePlacesIn(rel, text));
  const listed = [
    ...NAME_ENTRIES.flatMap((id) => ['src/i18n/en.ts', 'src/i18n/es.ts'].map((file) => [file, `'${id}'`, 'Shiba', 'entry', `the string table entry ${id}`])),
    ...NAME_PLACES,
  ];
  const out = [];
  const matches = (item, f) => item[0] === f.file && (item[1] === '' || item[1] === f.owner) && f.text.includes(item[2]);
  for (const item of listed) {
    const n = found.filter((f) => matches(item, f)).length;
    if (n !== 1) out.push(`${item[0]} ${item[1] || '(no declaration)'} "${item[2]}" (${item[4]}): found ${n} times, not once`);
  }
  for (const f of found) {
    if (!listed.some((item) => matches(item, f))) out.push(`${f.file} ${f.owner || '(no declaration)'}: ${JSON.stringify(f.text.trim().slice(0, 80))} holds the product's name and is not listed`);
  }
  return out;
}

const NAME_FILES = Object.fromEntries(nameFiles().map((rel) => [rel, readFileSync(join(APP, rel), 'utf8')]));

// ---------------------------------------------------------------------------
// The rules over today's tables
// ---------------------------------------------------------------------------

const all = (EN, ES) => ({
  quoted: quotedNameProblems(EN, ES),
  english: englishQuoteProblems(EN, ES),
  allowed: allowedQuoteProblems(ES),
  seed: seedPhraseProblems(ES),
  titles: titleProblems(EN, ES),
  contraction: contractionProblems(ES),
  unquoted: unquotedNameProblems(EN, ES),
});
const now = all(en, es);

console.log('check-word-rules: quoted names in Spanish');
check(`each of the ${QUOTED_NAMES.length} Spanish entries that quote a name quotes the Spanish name, taken from its entry, as often as listed`, now.quoted.length === 0, now.quoted.join('; '));
check('no Spanish entry quotes a text that is an English entry with another Spanish text (one quote allowed, with its reason)', now.english.length === 0, now.english.join('; '));
check('each allowed English quote is still in its entry', now.allowed.length === 0, now.allowed.join('; '));
check('the Spanish table never says «frase semilla»', now.seed.length === 0, now.seed.join('; '));

console.log('check-word-rules: names of controls and screens without quotation marks');
const afterNoun = Object.values(es).reduce((n, text) => n + [...text.matchAll(AFTER_NOUN)].length, 0);
check(`no Spanish sentence names a control or a screen, after one of ${CONTROL_NOUNS.length} nouns and without quotation marks, by the English of an entry Spanish translates (${afterNoun} such places read)`,
  now.unquoted.length === 0 && afterNoun > 20, now.unquoted.join('; '));
// Controls: what the rule leaves alone (the planted change adds no problem to those of the table).
check('…control: a name after a noun that Spanish keeps in English (Spanish equal to English) is not flagged',
  (() => {
    const ES = { ...es, 'home.link.multisig': en['home.link.multisig'] };
    ES['accounts.multisig.listHint'] = es['accounts.multisig.listHint'].replace(`«${es['readiness.multisig.title']}»`, en['home.link.multisig']);
    return ES['accounts.multisig.listHint'] !== es['accounts.multisig.listHint'] && unquotedNameProblems(en, ES).length === now.unquoted.length;
  })());
check('…control: a capitalised word after a noun that is no English entry is not flagged',
  (() => {
    const ES = { ...es, 'settings.apps.note': es['settings.apps.note'].replace('botón Conexión', 'botón Zorblat') };
    return ES['settings.apps.note'] !== es['settings.apps.note'] && unquotedNameProblems(en, ES).length === now.unquoted.length;
  })());

console.log('check-word-rules: titles');
const titleCount = Object.keys(en).filter(isTitle).length;
check(`no title ends with a full stop, in English or in Spanish (${titleCount} titles; ${FULL_STOP_KEPT.length} kept, each with its reason, and each still ending with one)`,
  now.titles.length === 0 && titleCount > 150, now.titles.join('; '));

console.log('check-word-rules: contractions in Spanish');
check('no Spanish entry says "de el" or "a el", nor does the session key\'s holder line with any holder entry', now.contraction.length === 0, now.contraction.join('; '));

// ---------------------------------------------------------------------------
// Mutants: each planted in a copy of the tables
// ---------------------------------------------------------------------------

console.log('check-word-rules: mutants (planted in copies of the tables)');
function mutant(label, rule, edit) {
  const EN = { ...en };
  const ES = { ...es };
  const anchored = edit(EN, ES);
  const problems = all(EN, ES)[rule];
  check(`mutant caught: ${label}`, anchored === true && problems.length > 0, anchored === true ? 'not caught' : 'anchor not found');
}
const swap = (table, id, from, to) => {
  if (typeof table[id] !== 'string' || count(table[id], from) !== 1) return false;
  table[id] = table[id].replace(from, to);
  return true;
};
mutant('the English list name quoted again in broadcast.tx.unknown', 'quoted', (EN, ES) => swap(ES, 'broadcast.tx.unknown', `«${es['pending.title']}»`, '«Pending on this phone»'));
mutant('the English list name quoted again in insights.pending.summary (the general rule)', 'english', (EN, ES) => swap(ES, 'insights.pending.summary', `«${es['pending.title']}»`, '«Pending on this phone»'));
mutant('the English button name «Check status» quoted again in broadcast.userop.open', 'quoted', (EN, ES) => swap(ES, 'broadcast.userop.open', `«${es['pending.userop.checkStatus']}»`, '«Check status»'));
mutant('the pending list renamed in Spanish while the sentences keep the old name', 'quoted', (EN, ES) => { ES['pending.title'] = 'Pendientes en este teléfono'; return true; });
mutant('settings.apps.note quoting the English "Manage connections" again', 'english', (EN, ES) => swap(ES, 'settings.apps.note', `"${es['browser.manageConnections']}"`, '"Manage connections"'));
mutant('an allowed English quote gone from its entry', 'allowed', (EN, ES) => swap(ES, 'inherit.backupFromGuardians', '“heirs”', '“herederos”'));
mutant('«frase semilla» back in welcome.intro', 'seed', (EN, ES) => swap(ES, 'welcome.intro', 'frase de recuperación', 'frase semilla'));
mutant('a full stop back on an English title (aa.lane.busyTitle)', 'titles', (EN) => { EN['aa.lane.busyTitle'] = `${en['aa.lane.busyTitle']}.`; return !en['aa.lane.busyTitle'].endsWith('.'); });
mutant('a full stop back on a Spanish title (aa.lanes.reservedTitle)', 'titles', (EN, ES) => { ES['aa.lanes.reservedTitle'] = `${es['aa.lanes.reservedTitle']}.`; return !es['aa.lanes.reservedTitle'].endsWith('.'); });
mutant('a full stop on a title of the ".title" form (pending.title)', 'titles', (EN, ES) => { ES['pending.title'] = `${es['pending.title']}.`; return !es['pending.title'].endsWith('.'); });
mutant('a title listed as keeping its full stop that has lost it', 'titles', (EN) => { EN['broadcast.open.title'] = en['broadcast.open.title'].replace(/\.$/, ''); return en['broadcast.open.title'].endsWith('.'); });
mutant('the merchant holder back to "el comercio" (joined: "en poder de el comercio")', 'contraction', (EN, ES) => { if (!es['sessions.holder.merchant'].startsWith('ese comercio')) return false; ES['sessions.holder.merchant'] = es['sessions.holder.merchant'].replace(/^ese comercio/, 'el comercio'); return true; });
mutant('the browser bar\'s button named "Connection" again in settings.apps.note ("botón Connection")', 'unquoted', (EN, ES) => swap(ES, 'settings.apps.note', 'botón Conexión', 'botón Connection'));
mutant('the Multisig screen named "Multisig" again, unquoted, in accounts.multisig.listHint', 'unquoted', (EN, ES) => swap(ES, 'accounts.multisig.listHint', `pantalla «${es['readiness.multisig.title']}»`, 'pantalla Multisig'));
mutant('the Multisig screen named "Multisig" again, unquoted, at the end of settings.multisig.listHint', 'unquoted', (EN, ES) => swap(ES, 'settings.multisig.listHint', `pantalla «${es['readiness.multisig.title']}».`, 'pantalla Multisig.'));
mutant('a sentence that begins with the noun ("Pestaña Activity")', 'unquoted', (EN, ES) => { if (en['home.link.activity'] === undefined || es['home.link.activity'] === en['home.link.activity']) return false; ES['accounts.multisig.listHint'] = `Pestaña ${en['home.link.activity']}. ${es['accounts.multisig.listHint']}`; return true; });
mutant('accounts.multisig.listHint quoting the English title «Multi-signature accounts»', 'quoted', (EN, ES) => swap(ES, 'accounts.multisig.listHint', `«${es['readiness.multisig.title']}»`, `«${en['readiness.multisig.title']}»`));
mutant('"de el" written in an entry', 'contraction', (EN, ES) => swap(ES, 'sessions.handover.body', 'el comercio', 'la clave de el comercio'));

console.log('check-word-rules: where the product\'s name is written');
const nameNow = nameProblems(NAME_FILES);
check(`the product's name is written in exactly the ${NAME_ENTRIES.length * 2 + NAME_PLACES.length} listed places (${NAME_ENTRIES.length} entries in each table, ` +
  `${NAME_PLACES.filter((p) => p[3] === 'shown').length} titles and sentences outside the tables, ${NAME_PLACES.filter((p) => p[3] === 'not wording').length} places that are not wording, ` +
  `${NAME_PLACES.filter((p) => p[3] === 'module').length} of the native module's name, ${NAME_PLACES.filter((p) => p[3] === 'app config').length} in app.json), each found once`,
  nameNow.length === 0, nameNow.join('; '));
{
  const planted = (label, rel, from, to) => {
    const text = NAME_FILES[rel];
    const anchored = typeof text === 'string' && text.split(from).length === 2;
    const problems = anchored ? nameProblems({ ...NAME_FILES, [rel]: text.replace(from, to) }) : [];
    check(`mutant caught: ${label}`, anchored && problems.length > 0, anchored ? 'not caught' : 'anchor not found');
  };
  planted('a new sentence with the name in a wallet module', 'src/wallet/deep-links.ts',
    "export const DEEP_LINK_UNKNOWN_SENTENCE = 'This link does not open anything in Shiba Wallet.';",
    "export const DEEP_LINK_UNKNOWN_SENTENCE = 'This link does not open anything in Shiba Wallet.';\nexport const OTHER = 'Open it in Shiba Wallet.';");
  planted('a new title with the name in a screen\'s JSX', 'src/screens/WelcomeScreen.tsx', '>Shiba Wallet</Text>', '>Shiba Wallet</Text><Text>Welcome to Shiba Wallet</Text>');
  planted('a new table entry with the name', 'src/i18n/en.ts', "  'lock.title': 'Shiba Wallet is locked',", "  'lock.title': 'Shiba Wallet is locked',\n  'lock.other': 'Shiba Wallet again',");
  planted('the name taken out of a listed entry (lock.title in Spanish)', 'src/i18n/es.ts', "'Shiba Wallet está bloqueada'", "'La billetera está bloqueada'");
  planted('the name taken out of a place that is not wording (PASSKEY_RP_NAME)', 'src/config/passkey.ts', "export const PASSKEY_RP_NAME = 'Shiba Wallet';", "export const PASSKEY_RP_NAME = 'Other Wallet';");
  planted('the isShibaWallet flag renamed in the injected provider', 'src/wallet/browser-provider-script.ts', 'isShibaWallet: true,', 'isOtherWallet: true,');
  planted('a listed sentence written a second time in its file', 'src/wallet/records-backup.ts',
    "'This file is not a Shiba Wallet records backup, or it is incomplete. Nothing was restored.';",
    "'This file is not a Shiba Wallet records backup, or it is incomplete. Nothing was restored.';\nconst AGAIN = 'This file is not a Shiba Wallet records backup.';");
  planted('app.json\'s name changed', 'app.json', '"name": "Shiba Wallet",', '"name": "Other Wallet",');
  planted('a new string with the name in app.json', 'app.json', '"name": "Shiba Wallet",', '"name": "Shiba Wallet",\n    "description": "Shiba Wallet",');
}

console.log(`\ncheck-word-rules: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
