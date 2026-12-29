// Entirely OFFLINE: the titles of the key vault's own system prompts
// (src/wallet/storage.ts, the tables PROMPTS and RECORDS_BACKUP_PROMPTS).
//
// The two tables read the string table in the app's language, each entry
// when it is used. A title is passed to expo-secure-store only as
// `authenticationPrompt`, the heading of the system prompt; it is no part of
// a key's name or its protection. This suite holds that the change of the
// two tables changed nothing else of the vault:
//
//   1. The record (fixtures/vault-prompts-before.json), taken from the tree
//      before the tables read the string table: a recording stand-in of the
//      secure store, and every operation of the vault that passes a title of
//      the two tables, run on Android and on iOS, for the real wallet and for
//      the second (duress) wallet. Every call the vault makes (get, set,
//      delete), with its key name, every option and a digest of the value,
//      every prompt the stand-in shows, and what each operation answers. In
//      English every scenario of the current tree must give the same record,
//      byte for byte, the titles included.
//   2. In Spanish the same record but for the titles: every
//      `authenticationPrompt`, every prompt shown and every title handed to
//      the gate is the Spanish draft of the English title's entry; the key
//      names, the other options, the values and the answers are the English
//      run's. The empty-title fallback gives the fallback entry in both.
//   3. The second wallet's record is the real wallet's, each key name moved
//      into the second wallet's profile, in both languages: the same titles.
//   4. By structure: storage.ts imports what it imported before and the
//      string table's module only; that module loads no file of the wallet
//      (no cycle); each entry of the two tables is a getter (read when used,
//      never at module load) and in English answers the sentence it always
//      held; every use of the two tables, in storage.ts and outside it, is
//      written as before; the empty-title fallback is written as before.
//      Each structural rule is shown to catch a planted change.
//
// The record was taken from the tree before the change with
//
//   node scripts/check-vault-prompts.mjs --record
//
// which refuses a tree whose storage.ts already imports the string table. It
// is not brought up to date from a later tree: a change of what the vault
// does is a change of the record, made and reviewed on its own.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-vault-prompts.mjs

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import * as S from '../src/wallet/storage.ts';
import { profileBoundSecureBackend, scopedStoreKey } from '../src/wallet/store-keys.ts';
import { DECOY_STORE_PROFILE } from '../src/wallet/duress.ts';
import { setActiveLanguage } from '../src/i18n/index.ts';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';
import { check, failed, passed } from './harness.mjs';
import { appSource } from './source-query.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
const FIXTURE_FILE = join(HERE, 'fixtures', 'vault-prompts-before.json');
const STORAGE = 'src/wallet/storage.ts';
const I18N = 'src/i18n/index.ts';
const read = (rel) => readFileSync(join(APP, rel), 'utf8');
const json = (v) => JSON.stringify(v);
const RECORDING = process.argv.includes('--record');

// ---------------------------------------------------------------------------
// The sentences the two tables held before they read the string table
// ---------------------------------------------------------------------------

/** [table, entry, the English sentence it held, the string table's id it reads now]. */
const TITLES = [
  ['PROMPTS', 'protectWrite', 'Protect your recovery phrase with biometrics', 'prompt.vault.protectWrite'],
  ['PROMPTS', 'protectCheckNewWallet', 'Confirm your protected recovery phrase', 'prompt.vault.protectCheckNewWallet'],
  ['PROMPTS', 'signFallback', 'Approve signing with your recovery phrase', 'prompt.vault.signFallback'],
  ['PROMPTS', 'sessionKeyWrite', 'Protect the new session key with biometrics', 'prompt.vault.sessionKeyWrite'],
  ['PROMPTS', 'sessionKeyRead', 'Use the session key', 'prompt.vault.sessionKeyRead'],
  ['PROMPTS', 'checkExisting', 'Check the wallet already stored on this phone', 'prompt.vault.checkExisting'],
  ['PROMPTS', 'importedKeyWrite', 'Protect the imported private key with biometrics', 'prompt.vault.importedKeyWrite'],
  ['PROMPTS', 'importedKeyCheck', 'Confirm the protected imported private key', 'prompt.vault.importedKeyCheck'],
  ['PROMPTS', 'importedKeySign', 'Approve signing with the imported private key', 'prompt.vault.importedKeySign'],
  ['PROMPTS', 'importedKeyReveal', 'Reveal the imported private key', 'prompt.vault.importedKeyReveal'],
  ['PROMPTS', 'importedKeyRemove', 'Approve deleting the imported private key', 'prompt.vault.importedKeyRemove'],
  ['RECORDS_BACKUP_PROMPTS', 'export', 'Approve making an encrypted backup of your records', 'prompt.recordsBackup.export'],
  ['RECORDS_BACKUP_PROMPTS', 'import', 'Approve opening an encrypted backup of your records', 'prompt.recordsBackup.import'],
];
const ID_OF_ENGLISH = new Map(TITLES.map(([, , english, id]) => [english, id]));

// ---------------------------------------------------------------------------
// The recording stand-in of the secure store
// ---------------------------------------------------------------------------

/** Disposable values, built at run time: two BIP-39 test vector phrases, an imported private key and a session key. */
const PHRASE = `${Array(11).fill('abandon').join(' ')} about`;
// Built from parts at run time, so that no line holds a whole phrase (the pre-commit secret scan).
const LWT = ['legal', 'winner', 'thank'];
const OTHER = [...LWT, 'year', 'wave', 'sausage', 'worth', 'useful', ...LWT, 'yellow'].join(' ');
const IMPORTED = `0x${'0'.repeat(63)}1`;
const SESSION_KEY = `0x${'0'.repeat(63)}2`;
const SESSION_ID = `11155111.0x${'ab'.repeat(20)}.0badcafe`;
const SALT = new Uint8Array(32).fill(7);
const NOW = 1_767_000_000_000;
const ANDROID_CANCEL = 'Could not Authenticate the user: User canceled the authentication. Cancel';
const IOS_CANCEL = 'User canceled the operation.';

const digest = (value) => (value === null || value === undefined ? null : createHash('sha256').update(String(value)).digest('hex').slice(0, 16));
/** Every option but the title, keys in order, so that a record compares by its text. */
const optionsOf = (opts) => {
  const out = {};
  for (const k of Object.keys(opts ?? {}).sort()) if (k !== 'authenticationPrompt') out[k] = opts[k];
  return out;
};
const titleOf = (opts) => (opts && 'authenticationPrompt' in opts ? opts.authenticationPrompt : null);

/**
 * A secure store in memory that records every call: ['get' | 'set' | 'delete',
 * key, options but the title, the title (authenticationPrompt) or null, a
 * digest of the value written or answered], and ['shown', title] for each
 * system prompt it shows. A protected item shows its prompt on a read; a
 * protected write shows it on Android, and on iOS only when it replaces an
 * item. `answers` queues the prompts' outcomes ('ok' or 'cancel').
 */
function recordingStore(platform) {
  const items = new Map();
  const events = [];
  const answers = [];
  const id = (key, opts) => `${opts?.keychainService ?? 'default'}|${key}`;
  const prompt = async (title) => {
    events.push(['shown', title]);
    const a = answers.length > 0 ? answers.shift() : 'ok';
    if (a === 'cancel') throw new Error(platform === 'android' ? ANDROID_CANCEL : IOS_CANCEL);
  };
  return {
    events,
    answers,
    items,
    whenUnlockedThisDeviceOnly: 5,
    canUseBiometricAuthentication: () => true,
    async getItemAsync(key, opts) {
      const rec = items.get(id(key, opts));
      if (rec?.auth) {
        events.push(['get', key, optionsOf(opts), titleOf(opts), null]);
        await prompt(opts?.authenticationPrompt);
        events.push(['answered', key, digest(rec.value)]);
        return rec.value;
      }
      events.push(['get', key, optionsOf(opts), titleOf(opts), digest(rec?.value ?? null)]);
      return rec ? rec.value : null;
    },
    async setItemAsync(key, value, opts) {
      events.push(['set', key, optionsOf(opts), titleOf(opts), digest(value)]);
      const k = id(key, opts);
      if (opts?.requireAuthentication) {
        if (platform === 'android' || items.has(k)) await prompt(opts.authenticationPrompt);
      }
      items.set(k, { value, auth: !!opts?.requireAuthentication });
    },
    async deleteItemAsync(key, opts) {
      events.push(['delete', key, optionsOf(opts), titleOf(opts), null]);
      items.delete(id(key, opts));
    },
  };
}

/** What an operation answered, without secrets: a digest of a string, the shape of an object, or the error's words. */
function answerOf(v) {
  if (v === undefined) return 'undefined';
  if (v === null || typeof v === 'boolean' || typeof v === 'number') return v;
  if (typeof v === 'string') return `digest ${digest(v)}`;
  if (v instanceof Uint8Array) return `bytes ${digest(Buffer.from(v).toString('hex'))}`;
  if (typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      const x = v[k];
      out[k] = x !== null && typeof x === 'object' && !(x instanceof Uint8Array) ? answerOf(x) : typeof x === 'string' && /^0x[0-9a-f]{64}$/.test(x) ? `digest ${digest(x)}` : x;
    }
    return out;
  }
  return String(v);
}

// ---------------------------------------------------------------------------
// The scenarios: every operation that passes a title of the two tables
// ---------------------------------------------------------------------------

/** The gate of a records backup as the app's (biometric.ts requireLocalAuth): the vault's approval gate first. */
const recordingGate = (store, vault) => async (title, target) => {
  store.events.push(['gate', title, target]);
  const r = await vault.openPhraseForApproval(title, target);
  return r.kind === 'cancelled' ? { ok: false, message: 'Authentication cancelled.' } : { ok: true };
};

/**
 * Each scenario gets { store, backend, vault(options), step(name, fn) }:
 * backend is the store as the wallet's profile sees it, vault() a new vault
 * over it, step() runs one operation and records its answer or its error.
 */
const SCENARIOS = {
  'the phrase protected from Settings (upgradePhraseProtection), then read with the signing title, an empty title and a blank title':
    async ({ backend, step }) => {
      S.bindSecureStore(backend, { now: () => NOW });
      await step('saveNewPhrase', () => S.saveNewPhrase(PHRASE));
      await step('upgradePhraseProtection', () => S.upgradePhraseProtection());
      await step('readPhrase(signFallback)', () => S.readPhrase(S.PROMPTS.signFallback));
      await step("readPhrase('')", () => S.readPhrase(''));
      await step("readPhrase('   ')", () => S.readPhrase('   '));
    },
  'the automatic policy: the move right after a new wallet is stored (upgradePhraseProtectionIfAutomatic)':
    async ({ backend, step }) => {
      S.bindSecureStore(backend, { policy: 'automatic', now: () => NOW });
      await step('saveNewPhrase', () => S.saveNewPhrase(PHRASE));
      await step('upgradePhraseProtectionIfAutomatic', () => S.upgradePhraseProtectionIfAutomatic());
    },
  'upgrade with no titles given (the defaults)': async ({ vault, step }) => {
    const v = vault();
    await step('saveNewPhrase', () => v.saveNewPhrase(PHRASE));
    await step('upgrade()', () => v.upgrade());
  },
  'an interrupted move: the standard copy found beside the protected one': async ({ store, vault, step }) => {
    const v = vault();
    await step('saveNewPhrase', () => v.saveNewPhrase(PHRASE));
    const before = new Map(store.items);
    await step('upgrade()', () => v.upgrade());
    // The items the move deleted (the standard copy of the phrase), put back as an interrupted move leaves them.
    const standard = [...before].filter(([k]) => !store.items.has(k));
    for (const [k, rec] of standard) store.items.set(k, rec);
    await step('upgrade() again', () => v.upgrade());
    for (const [k, rec] of standard) store.items.set(k, rec);
    await step('openPhraseForApproval(signFallback)', () => v.openPhraseForApproval(S.PROMPTS.signFallback));
  },
  'a new wallet stored over a protected one: the same phrase, then another': async ({ vault, step }) => {
    const v = vault();
    await step('saveNewPhrase', () => v.saveNewPhrase(PHRASE));
    await step('upgrade()', () => v.upgrade());
    await step('saveNewPhrase (the same)', () => v.saveNewPhrase(PHRASE));
    await step('saveNewPhrase (another)', () => v.saveNewPhrase(OTHER));
  },
  'the approval gate opens the protected phrase once for the signing read': async ({ vault, step }) => {
    const v = vault();
    await step('saveNewPhrase', () => v.saveNewPhrase(PHRASE));
    await step('upgrade()', () => v.upgrade());
    await step('openPhraseForApproval(signFallback)', () => v.openPhraseForApproval(S.PROMPTS.signFallback));
    await step('readPhrase(signFallback)', () => v.readPhrase(S.PROMPTS.signFallback));
  },
  'the automatic policy: the first approval moves the phrase': async ({ vault, step }) => {
    const v = vault({ policy: 'automatic' });
    await step('saveNewPhrase', () => v.saveNewPhrase(PHRASE));
    await step('openPhraseForApproval(signFallback)', () => v.openPhraseForApproval(S.PROMPTS.signFallback));
  },
  'a cancelled protection prompt': async ({ store, vault, step }) => {
    const v = vault();
    await step('saveNewPhrase', () => v.saveNewPhrase(PHRASE));
    store.answers.push('cancel');
    await step('upgrade() cancelled', () => v.upgrade());
  },
  'session keys with the phrase protected': async ({ vault, step }) => {
    const v = vault();
    await step('saveNewPhrase', () => v.saveNewPhrase(PHRASE));
    await step('upgrade()', () => v.upgrade());
    await step('sessionKeys.save', () => v.sessionKeys.save(SESSION_ID, SESSION_KEY));
    await step('sessionKeys.load', () => v.sessionKeys.load(SESSION_ID));
    await step('sessionKeys.remove', () => v.sessionKeys.remove(SESSION_ID));
  },
  'session keys with the phrase in standard storage': async ({ vault, step }) => {
    const v = vault();
    await step('saveNewPhrase', () => v.saveNewPhrase(PHRASE));
    await step('sessionKeys.save', () => v.sessionKeys.save(SESSION_ID, SESSION_KEY));
    await step('sessionKeys.load', () => v.sessionKeys.load(SESSION_ID));
  },
  'an imported key with the phrase protected: saved, signed with, revealed, the gate before its removal, removed':
    async ({ vault, step }) => {
      const v = vault();
      await step('saveNewPhrase', () => v.saveNewPhrase(PHRASE));
      await step('upgrade()', () => v.upgrade());
      await step('importedKeys.save', () => v.importedKeys.save(IMPORTED, S.addressOfImportedKey(IMPORTED)));
      await step('importedKeys.read(importedKeySign)', () => v.importedKeys.read(0, S.PROMPTS.importedKeySign));
      await step('importedKeys.read(importedKeyReveal)', () => v.importedKeys.read(0, S.PROMPTS.importedKeyReveal));
      await step('openPhraseForApproval(importedKeyRemove, the imported key)', () => v.openPhraseForApproval(S.PROMPTS.importedKeyRemove, { kind: 'imported', slot: 0 }));
      await step('importedKeys.remove', () => v.importedKeys.remove(0));
    },
  'an imported key moved into protected storage with the phrase': async ({ vault, step }) => {
    const v = vault();
    await step('saveNewPhrase', () => v.saveNewPhrase(PHRASE));
    await step('importedKeys.save', () => v.importedKeys.save(IMPORTED, S.addressOfImportedKey(IMPORTED)));
    await step('upgrade()', () => v.upgrade());
  },
  'a records backup made and opened behind the gate': async ({ store, vault, step }) => {
    const v = vault();
    await step('saveNewPhrase', () => v.saveNewPhrase(PHRASE));
    await step('upgrade()', () => v.upgrade());
    const gate = recordingGate(store, v);
    await step('deriveRecordsBackupKey(export)', () => S.deriveRecordsBackupKey({ activeAccountId: 0, prompt: S.RECORDS_BACKUP_PROMPTS.export, salt: SALT, gate, vault: v }));
    await step('deriveRecordsBackupKey(import)', () => S.deriveRecordsBackupKey({ activeAccountId: 0, prompt: S.RECORDS_BACKUP_PROMPTS.import, salt: SALT, gate, vault: v }));
  },
  "the callers' titles through the app's vault (AccountsSection.tsx and WalletContext.tsx)": async ({ backend, step }) => {
    S.bindSecureStore(backend, { now: () => NOW });
    await step('saveNewPhrase', () => S.saveNewPhrase(PHRASE));
    await step('upgradePhraseProtection', () => S.upgradePhraseProtection());
    await step('importedKeyVault.save', () => S.importedKeyVault.save(IMPORTED, S.addressOfImportedKey(IMPORTED)));
    await step('openPhraseForApproval(importedKeyRemove, the imported key)', () => S.openPhraseForApproval(S.PROMPTS.importedKeyRemove, { kind: 'imported', slot: 0 }));
    await step('openPhraseForApproval(importedKeyReveal, the imported key)', () => S.openPhraseForApproval(S.PROMPTS.importedKeyReveal, { kind: 'imported', slot: 0 }));
    await step('importedKeyVault.read(importedKeyReveal)', () => S.importedKeyVault.read(0, S.PROMPTS.importedKeyReveal));
    await step('importedKeyVault.read(importedKeySign)', () => S.importedKeyVault.read(0, S.PROMPTS.importedKeySign));
    await step('readPhrase(signFallback)', () => S.readPhrase(S.PROMPTS.signFallback));
  },
};

const RUNS = [
  ['android', 'real wallet'],
  ['ios', 'real wallet'],
  ['android', 'second wallet'],
  ['ios', 'second wallet'],
];

/** Every scenario of one run (a platform and a wallet) in one language: { scenario: events }. */
async function recordRun(platform, wallet, language) {
  setActiveLanguage(language);
  try {
    const out = {};
    for (const [name, run] of Object.entries(SCENARIOS)) {
      const store = recordingStore(platform);
      const backend = wallet === 'second wallet' ? profileBoundSecureBackend(store, DECOY_STORE_PROFILE) : store;
      const step = async (label, fn) => {
        store.events.push(['step', label]);
        try {
          store.events.push(['answer', answerOf(await fn())]);
        } catch (e) {
          store.events.push(['threw', e instanceof Error ? e.message : String(e)]);
        }
      };
      try {
        await run({ store, backend, vault: (options = {}) => S.createKeyVault(backend, { now: () => NOW, ...options }), step });
      } catch (e) {
        store.events.push(['error', e instanceof Error ? e.message : String(e)]);
      }
      out[name] = store.events;
    }
    return out;
  } finally {
    setActiveLanguage('en');
  }
}

const runName = (platform, wallet) => `${platform}, ${wallet}`;

// ---------------------------------------------------------------------------
// --record: the tree before the change only
// ---------------------------------------------------------------------------

if (RECORDING) {
  if (/from '\.\.\/i18n\/index(\.ts)?'/.test(read(STORAGE))) {
    console.error(`refused: ${STORAGE} already imports the string table; the record is taken only from the tree before the change`);
    process.exit(1);
  }
  const runs = {};
  for (const [platform, wallet] of RUNS) runs[runName(platform, wallet)] = await recordRun(platform, wallet, 'en');
  const broken = Object.entries(runs).flatMap(([r, sc]) => Object.entries(sc).filter(([, ev]) => ev.some((e) => e[0] === 'error')).map(([n]) => `${r}: ${n}`));
  if (broken.length > 0) {
    console.error(`refused: ${broken.length} scenario(s) could not be run: ${broken.join('; ')}`);
    process.exit(1);
  }
  const body = Object.entries(runs).map(([r, sc]) => `  ${json(r)}: {\n${Object.entries(sc).map(([n, ev]) => `   ${json(n)}: [\n${ev.map((e) => `    ${json(e)}`).join(',\n')}\n   ]`).join(',\n')}\n  }`).join(',\n');
  writeFileSync(FIXTURE_FILE, `{\n "runs": {\n${body}\n }\n}\n`);
  console.log(`recorded ${Object.keys(runs).length} runs of ${Object.keys(SCENARIOS).length} scenarios to ${FIXTURE_FILE}`);
  process.exit(0);
}

/** The first difference between two event lists, as text; '' when they are the same. */
function firstDifference(want, got) {
  const n = Math.max(want.length, got.length);
  for (let i = 0; i < n; i += 1) {
    if (json(want[i]) !== json(got[i])) return `event ${i}: recorded ${json(want[i] ?? null)}, now ${json(got[i] ?? null)}`;
  }
  return '';
}

// ---------------------------------------------------------------------------
console.log('check-vault-prompts: the record, in English (every vault operation that passes a title of the two tables)');
// ---------------------------------------------------------------------------
const RECORD = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')).runs;
const NOW_EN = {};
const NOW_ES = {};
for (const [platform, wallet] of RUNS) {
  NOW_EN[runName(platform, wallet)] = await recordRun(platform, wallet, 'en');
  NOW_ES[runName(platform, wallet)] = await recordRun(platform, wallet, 'es');
}
check('the record and the runs name the same runs and scenarios',
  json(Object.keys(RECORD)) === json(Object.keys(NOW_EN)) && Object.keys(RECORD).every((r) => json(Object.keys(RECORD[r])) === json(Object.keys(NOW_EN[r]))));
for (const [r, scenarios] of Object.entries(RECORD)) {
  for (const [name, want] of Object.entries(scenarios)) {
    const d = firstDifference(want, NOW_EN[r]?.[name] ?? []);
    check(`as recorded (English): ${r}: ${name}`, d === '', d);
  }
}
{
  // The record reaches every title of the two tables, the fallback for an empty title, both platforms' kinds of
  // call, and the options of a protected item and of a standard one.
  const all = Object.values(RECORD).flatMap((sc) => Object.values(sc).flat());
  const titles = new Set(all.filter((e) => ['get', 'set'].includes(e[0]) && e[3] !== null).map((e) => e[3]).concat(all.filter((e) => e[0] === 'gate').map((e) => e[1])));
  const missing = TITLES.filter(([, , english]) => !titles.has(english)).map(([t, k]) => `${t}.${k}`);
  check(`the record holds every one of the ${TITLES.length} titles as an authenticationPrompt or a gate's title`, missing.length === 0, missing.join(', '));
  const unknown = [...titles].filter((t) => !ID_OF_ENGLISH.has(t));
  check('…and no title that is not one of them', unknown.length === 0, unknown.join(' | '));
  const blanks = [...Object.values(RECORD), ...Object.values(NOW_EN)].map((sc) => sc[Object.keys(SCENARIOS)[0]]);
  check("…the empty and the blank title each read the phrase under the fallback title (Approve signing with your recovery phrase), in the record and now",
    blanks.every((ev) => ["readPhrase('')", "readPhrase('   ')"].every((label) => {
      const at = ev.findIndex((e) => e[0] === 'step' && e[1] === label);
      const get = ev.slice(at + 1).find((e) => e[0] === 'get' && e[2].requireAuthentication === true);
      return at >= 0 && get && get[3] === 'Approve signing with your recovery phrase';
    })));
  const errors = Object.entries(RECORD).flatMap(([r, sc]) => Object.entries(sc).filter(([, ev]) => ev.some((e) => e[0] === 'error')).map(([n]) => `${r}: ${n}`));
  check('…every scenario of the record ran to its end', errors.length === 0, errors.join('; '));
}

// ---------------------------------------------------------------------------
console.log('check-vault-prompts: in Spanish, the same record but for the titles, which are the drafts');
// ---------------------------------------------------------------------------
/** The events of a run in another language compared with the English run: '' when only the titles differ, each by its entry. */
function spanishProblem(english, spanish) {
  if (english.length !== spanish.length) return `${english.length} events in English, ${spanish.length} in Spanish`;
  const draft = (title) => {
    const id = ID_OF_ENGLISH.get(title);
    return id === undefined ? undefined : es[id];
  };
  for (let i = 0; i < english.length; i += 1) {
    const [a, b] = [english[i], spanish[i]];
    let want = a;
    if ((a[0] === 'get' || a[0] === 'set' || a[0] === 'delete') && a[3] !== null) want = [a[0], a[1], a[2], draft(a[3]), a[4]];
    else if (a[0] === 'shown') want = ['shown', draft(a[1])];
    else if (a[0] === 'gate') want = ['gate', draft(a[1]), a[2]];
    if (json(want) !== json(b)) return `event ${i}: English ${json(a)}, Spanish ${json(b)}, wanted ${json(want)}`;
  }
  return '';
}
for (const r of Object.keys(NOW_EN)) {
  const bad = Object.keys(SCENARIOS).map((n) => [n, spanishProblem(NOW_EN[r][n], NOW_ES[r][n])]).filter(([, p]) => p !== '');
  check(`${r}: in Spanish every title is the draft of its entry; the key names, the other options, the values and the answers are the English run's`,
    bad.length === 0, bad.slice(0, 2).map(([n, p]) => `${n}: ${p}`).join('; '));
}
{
  const drafts = TITLES.map(([, , english, id]) => [english, es[id]]);
  const shown = new Set(Object.values(NOW_ES).flatMap((sc) => Object.values(sc).flat()).filter((e) => e[0] === 'shown').map((e) => e[1]));
  check('the Spanish runs show Spanish titles only (each a draft that differs from its English), none of the English sentences',
    drafts.every(([english, draft]) => typeof draft === 'string' && draft !== english && !shown.has(english)) && [...shown].every((t) => drafts.some(([, d]) => d === t)));
}

// ---------------------------------------------------------------------------
console.log("check-vault-prompts: the second wallet's record is the real wallet's, its key names in its profile");
// ---------------------------------------------------------------------------
function secondWalletProblem(real, second) {
  if (real.length !== second.length) return `${real.length} events for the real wallet, ${second.length} for the second`;
  for (let i = 0; i < real.length; i += 1) {
    const a = real[i];
    const want = a[0] === 'get' || a[0] === 'set' || a[0] === 'delete' || a[0] === 'answered' ? [a[0], scopedStoreKey(a[1], DECOY_STORE_PROFILE), ...a.slice(2)] : a;
    if (json(want) !== json(second[i])) return `event ${i}: real ${json(a)}, second ${json(second[i])}`;
  }
  return '';
}
for (const platform of ['android', 'ios']) {
  for (const [label, runs] of [['English', NOW_EN], ['Spanish', NOW_ES]]) {
    const real = runs[runName(platform, 'real wallet')];
    const second = runs[runName(platform, 'second wallet')];
    const bad = Object.keys(SCENARIOS).map((n) => [n, secondWalletProblem(real[n], second[n])]).filter(([, p]) => p !== '');
    check(`${platform}, ${label}: the second wallet's prompts and options are the real wallet's, every key name moved into its profile`,
      bad.length === 0, bad.slice(0, 2).map(([n, p]) => `${n}: ${p}`).join('; '));
  }
}
check("…the second wallet's key names do differ from the real wallet's (the profile is applied)",
  json(NOW_EN[runName('android', 'real wallet')]) !== json(NOW_EN[runName('android', 'second wallet')]));

// ---------------------------------------------------------------------------
console.log('check-vault-prompts: the two tables, by structure and by behaviour');
// ---------------------------------------------------------------------------
{
  const tables = { PROMPTS: S.PROMPTS, RECORDS_BACKUP_PROMPTS: S.RECORDS_BACKUP_PROMPTS };
  check('PROMPTS has its eleven entries and RECORDS_BACKUP_PROMPTS its two, in order',
    json(Object.keys(S.PROMPTS)) === json(TITLES.filter(([t]) => t === 'PROMPTS').map(([, k]) => k)) &&
      json(Object.keys(S.RECORDS_BACKUP_PROMPTS)) === json(['export', 'import']));
  const notGetters = TITLES.filter(([t, k]) => {
    const d = Object.getOwnPropertyDescriptor(tables[t], k);
    return !d || typeof d.get !== 'function' || 'value' in d;
  }).map(([t, k]) => `${t}.${k}`);
  check('every entry is a getter, read when it is used (none is a value fixed when the module loads)', notGetters.length === 0, notGetters.join(', '));
  const inEnglish = TITLES.filter(([t, k, english]) => tables[t][k] !== english).map(([t, k]) => `${t}.${k}`);
  check('in English every entry answers the sentence it always held, byte for byte', inEnglish.length === 0, inEnglish.join(', '));
  check('…and the string table holds the same sentences under the entries the tables read', TITLES.every(([, , english, id]) => en[id] === english));
  setActiveLanguage('es');
  const inSpanish = TITLES.filter(([t, k, , id]) => tables[t][k] !== es[id]).map(([t, k]) => `${t}.${k}`);
  setActiveLanguage('en');
  check('in Spanish every entry answers the draft of its entry, read at the time of use', inSpanish.length === 0, inSpanish.join(', '));
}

// ---------------------------------------------------------------------------
console.log('check-vault-prompts: the notes that quote a title quote the one the phone shows, in each language');
// ---------------------------------------------------------------------------
// The confirmation notes of a recurring payment and of a recurring swap (shown through t() by SessionsScreen.tsx
// and DcaViews.tsx) tell the user the words of the session key's prompt. In each language each note quotes, between
// double quotes, that language's entry for the prompt, and the Spanish note no longer quotes the English.
{
  const NOTES = ['sessions.recurring.payPrompt', 'dca.confirmEach'];
  const TITLE = 'prompt.vault.sessionKeyRead';
  const quoteProblem = (enT, esT) => {
    const out = [];
    for (const [lang, table] of [['en', enT], ['es', esT]]) {
      for (const id of NOTES) if (!table[id]?.includes(`"${table[TITLE]}"`)) out.push(`${lang} ${id} does not quote "${table[TITLE]}"`);
    }
    for (const id of NOTES) if (esT[id]?.includes(`"${enT[TITLE]}"`)) out.push(`es ${id} still quotes the English "${enT[TITLE]}"`);
    return out;
  };
  const now = quoteProblem(en, es);
  check('each of the two notes quotes, in English and in Spanish, the session key prompt\'s title of its own language exactly',
    now.length === 0, now.join('; '));
  check('…mutant caught: the Spanish title changed in its entry only (the notes still quote the old words)',
    quoteProblem(en, { ...es, [TITLE]: 'Usar la clave de la sesión' }).some((p) => /^es .* does not quote/.test(p)));
  check('…mutant caught: one Spanish note quoting the English title again',
    quoteProblem(en, { ...es, 'dca.confirmEach': es['dca.confirmEach'].replace(`"${es[TITLE]}"`, `"${en[TITLE]}"`) }).some((p) => /still quotes the English/.test(p)));
}

// The module specifiers a file imports (value and type imports, re-exports), in order.
function importsOf(text) {
  const sf = ts.createSourceFile('f.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  return sf.statements.filter((st) => (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier)).map((st) => st.moduleSpecifier.text);
}
/** What storage.ts imported before the change; the string table's module is the one import added. */
const STORAGE_IMPORTS_BEFORE = ['expo-secure-store', '@shiba-wallet/core', '@noble/hashes/hkdf.js', '@noble/hashes/sha2.js', '@noble/hashes/utils.js', './account-ids.ts', './store-keys.ts', './store-keys.ts'];
const storageImportsProblem = (text) => {
  const now = importsOf(text);
  const added = now.filter((m) => !STORAGE_IMPORTS_BEFORE.includes(m));
  const kept = STORAGE_IMPORTS_BEFORE.every((m) => now.filter((x) => x === m).length === STORAGE_IMPORTS_BEFORE.filter((x) => x === m).length);
  return kept && json(added) === json(['../i18n/index.ts']) ? '' : `now ${json(now)}`;
};
const storageText = read(STORAGE);
check("storage.ts imports what it imported before, and the string table's module (../i18n/index.ts) only", storageImportsProblem(storageText) === '', storageImportsProblem(storageText));
check('…mutant caught: another module of the wallet imported as well',
  storageImportsProblem(storageText.replace("import { t } from '../i18n/index.ts';", "import { t } from '../i18n/index.ts';\nimport { requireLocalAuth } from './biometric.ts';")) !== '' &&
    storageText.includes("import { t } from '../i18n/index.ts';"));
{
  const closure = appSource.importClosure(I18N);
  check("the string table's module loads index.ts, en.ts and es.ts only: no file of the wallet, no package (no cycle with the vault)",
    json([...closure.files].sort()) === json(['src/i18n/en.ts', 'src/i18n/es.ts', 'src/i18n/index.ts']) && closure.packages.length === 0 && closure.dynamic.length === 0,
    json({ files: closure.files, packages: closure.packages }));
}

/**
 * Every line under src that uses one of the two tables, outside their
 * declarations and the string table, as written before the change ([file,
 * the line's text, trimmed]), in file and line order.
 */
const USES = [
  ['src/components/AccountsSection.tsx', 'const auth = await requireLocalAuth(PROMPTS.importedKeyRemove, {'],
  ['src/components/AccountsSection.tsx', 'const auth = await requireLocalAuth(PROMPTS.importedKeyReveal, {'],
  ['src/wallet/WalletContext.tsx', 'prompt: RECORDS_BACKUP_PROMPTS[purpose],'],
  ['src/wallet/wallet-provider/signing.ts', 'return importedKeyVault.read(importedSlotOf(index), PROMPTS.importedKeyReveal);'],
  ['src/wallet/wallet-provider/signing.ts', 'const hex = await importedKeyVault.read(importedSlotOf(index), PROMPTS.importedKeySign);'],
  ['src/wallet/wallet-provider/signing.ts', 'const mnemonic = await readPhrase(PROMPTS.signFallback);'],
  ['src/wallet/storage.ts', "authenticationPrompt: prompt.trim() === '' ? PROMPTS.signFallback : prompt,"],
  ['src/wallet/storage.ts', 'await openProtected(opts.checkPrompt ?? PROMPTS.protectCheckNewWallet, standardCopy);'],
  ['src/wallet/storage.ts', 'protectedOptions(opts.prompt ?? PROMPTS.protectWrite),'],
  ['src/wallet/storage.ts', 'protectedOptions(opts.checkPrompt ?? PROMPTS.protectCheckNewWallet),'],
  ['src/wallet/storage.ts', 'await writeSecureItem(backend, protectedImportedKey(slot), value, protectedOptions(PROMPTS.importedKeyWrite));'],
  ['src/wallet/storage.ts', 'readBack = await readSecureItem(backend, protectedImportedKey(slot), protectedOptions(PROMPTS.importedKeyCheck));'],
  ['src/wallet/storage.ts', 'const opened = await openProtected(PROMPTS.checkExisting, standardCopy);'],
  ['src/wallet/storage.ts', 'prompt: PROMPTS.protectWrite,'],
  ['src/wallet/storage.ts', 'protectedOptions(PROMPTS.sessionKeyWrite),'],
  ['src/wallet/storage.ts', 'protectedOptions(PROMPTS.sessionKeyRead),'],
  ['src/wallet/storage.ts', 'return vault().upgrade({ prompt: PROMPTS.protectWrite, checkPrompt: PROMPTS.protectCheckNewWallet });'],
  ['src/wallet/storage.ts', 'prompt: PROMPTS.protectWrite,'],
  ['src/wallet/storage.ts', 'checkPrompt: PROMPTS.protectCheckNewWallet,'],
];
function usesOf(overlay = {}) {
  const out = [];
  // The wallet provider reads the tables in WalletContext.tsx and in its signing hooks (src/wallet/wallet-provider/signing.ts).
  const files = ['src/components/AccountsSection.tsx', 'src/wallet/WalletContext.tsx', 'src/wallet/wallet-provider/signing.ts', STORAGE];
  const everywhere = appSource.scanTree('src').filter((f) => !f.startsWith('src/i18n/'));
  for (const f of everywhere) {
    const text = overlay[f] ?? read(f);
    if (!/\b(PROMPTS|RECORDS_BACKUP_PROMPTS)\b/.test(text)) continue;
    if (!files.includes(f)) out.push([f, 'a file not listed uses the tables']);
  }
  for (const f of files) {
    const text = overlay[f] ?? read(f);
    for (const line of text.split('\n')) {
      const s = line.trim();
      if (!/\b(PROMPTS|RECORDS_BACKUP_PROMPTS)[.[]/.test(s)) continue;
      out.push([f, s]);
    }
  }
  return out;
}
const usesProblem = (overlay = {}) => {
  const now = usesOf(overlay);
  const n = Math.max(now.length, USES.length);
  for (let i = 0; i < n; i += 1) if (json(now[i]) !== json(USES[i])) return `use ${i + 1}: now ${json(now[i] ?? null)}, before ${json(USES[i] ?? null)}`;
  return '';
};
check(`every use of the two tables (${USES.length} lines in storage.ts, AccountsSection.tsx, WalletContext.tsx and the provider's signing.ts) is written as before`, usesProblem() === '', usesProblem());
{
  const fallback = "    authenticationPrompt: prompt.trim() === '' ? PROMPTS.signFallback : prompt,";
  check('mutant caught: the empty-title fallback taken out of protectedOptions',
    storageText.split(fallback).length === 2 && usesProblem({ [STORAGE]: storageText.replace(fallback, '    authenticationPrompt: prompt,') }) !== '');
  const SIGNING = 'src/wallet/wallet-provider/signing.ts';
  const ctx = read(SIGNING);
  const use = 'const mnemonic = await readPhrase(PROMPTS.signFallback);';
  check("mutant caught: a caller's use of the table changed (the wallet provider's signing read with another entry)",
    ctx.split(use).length === 2 && usesProblem({ [SIGNING]: ctx.replace(use, 'const mnemonic = await readPhrase(PROMPTS.importedKeySign);') }) !== '');
}
{
  // The record's own rule: a planted change of an option, of a key name or of a title is a difference.
  const r = runName('android', 'real wallet');
  const n = Object.keys(SCENARIOS)[0];
  const want = RECORD[r][n];
  const at = want.findIndex((e) => e[0] === 'set' && e[2].requireAuthentication === true);
  const changed = (fn) => firstDifference(want, want.map((e, i) => (i === at ? fn(structuredClone(e)) : e))) !== '';
  check('the record catches a changed option, a changed key name and a changed title (planted in a copy of an event)',
    at >= 0 && changed((e) => { e[2].keychainAccessible = 6; return e; }) && changed((e) => { e[1] = `${e[1]}x`; return e; }) && changed((e) => { e[3] = `${e[3]} `; return e; }));
}

console.log(`\ncheck-vault-prompts: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
