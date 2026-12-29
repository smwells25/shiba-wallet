// Entirely OFFLINE: rules of wording held over the whole string table
// (src/i18n/en.ts and src/i18n/es.ts), each in its own function that reads
// two tables, so that every rule is also shown to catch a planted change in
// a copy of the tables.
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
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-word-rules.mjs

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
// The rules over today's tables
// ---------------------------------------------------------------------------

const all = (EN, ES) => ({
  quoted: quotedNameProblems(EN, ES),
  english: englishQuoteProblems(EN, ES),
  allowed: allowedQuoteProblems(ES),
  seed: seedPhraseProblems(ES),
  titles: titleProblems(EN, ES),
  contraction: contractionProblems(ES),
});
const now = all(en, es);

console.log('check-word-rules: quoted names in Spanish');
check(`each of the ${QUOTED_NAMES.length} Spanish entries that quote a name quotes the Spanish name, taken from its entry, as often as listed`, now.quoted.length === 0, now.quoted.join('; '));
check('no Spanish entry quotes a text that is an English entry with another Spanish text (one quote allowed, with its reason)', now.english.length === 0, now.english.join('; '));
check('each allowed English quote is still in its entry', now.allowed.length === 0, now.allowed.join('; '));
check('the Spanish table never says «frase semilla»', now.seed.length === 0, now.seed.join('; '));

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
mutant('"de el" written in an entry', 'contraction', (EN, ES) => swap(ES, 'sessions.handover.body', 'el comercio', 'la clave de el comercio'));

console.log(`\ncheck-word-rules: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
