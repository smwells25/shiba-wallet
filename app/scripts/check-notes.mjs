// Exercises transaction notes and the Activity export (feature 87,
// src/wallet/notes.ts) fully offline: an in-memory store stands in for
// AsyncStorage; transaction ids are constructed here. Nothing touches the
// network.
//
// Covered: the note sanitizer (the shared display-name sanitizer plus the
// 280-code-point bound), id normalization per network family, the store's
// strict parse and read-only state for damaged data, Reset and the wipe,
// the write queue, the key rule for smart-account operations (a note saved
// under the UserOperation hash is found under the bundle transaction once
// linked, or through the decoded row's UserOperation hashes), the CSV
// format (RFC 4180 quoting with CRLF line ends; OWASP's CSV-injection
// defusal), exact amounts, the export's row set (exactly the loaded
// entries), the file name, the gains report's shape (phase 25 item 3: its
// column header, the shared CSV rules, a gap result's rows, its file name
// and directory), and mutation checks that break the sanitizer, the formula
// defusal, the read-only rule, the link, the export's row set and the gains
// report's columns and directory.
//
// It also holds the source sweeps over the scroll views that hold text
// fields: taps reach a button while the keyboard is open, the iOS keyboard
// insets of pass p29-B, and (slice p29-O) the app's own ScrollView
// (src/components/ScrollView.tsx), which keeps the focused field visible when
// the Android keyboard opens, with its offset rule run on measured values and
// in-suite mutants of both.
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-notes.mjs

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as notes from '../src/wallet/notes.ts';
import { directionLabel } from '../src/wallet/history.ts';
import { check, failed, passed } from './harness.mjs';
import { appSource } from './source-query.mjs';
import { wcSheetText } from './wc-sheet-source.mjs';
import { partsText, readScreen, screenParts } from './screen-parts.mjs';
import { translateIn } from '../src/i18n/index.ts';

const {
  ACTIVITY_CSV_HEADER,
  MAX_NOTE_LENGTH,
  MAX_NOTES,
  NOTES_READ_ONLY_MESSAGE,
  TX_NOTES_KEY,
  activityCsv,
  activityExportFileName,
  activityExportRows,
  csvDocument,
  csvField,
  defuseFormula,
  exportDate,
  findNote,
  indexNotes,
  linkUserOperation,
  loadNotes,
  normalizeNoteNetwork,
  normalizeTxId,
  normalizeUserOpHash,
  resetNotes,
  sanitizeNote,
  saveNote,
  wipeTransactionNotes,
} = notes;

const HERE = dirname(fileURLToPath(import.meta.url));

async function rejects(fn) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

function memoryStore(initial = {}, { withRemove = true } = {}) {
  const map = new Map(Object.entries(initial));
  const store = {
    map,
    writes: 0,
    async getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async setItem(key, value) {
      store.writes += 1;
      map.set(key, value);
    },
  };
  if (withRemove) {
    store.removeItem = async (key) => {
      map.delete(key);
    };
  }
  return store;
}

const SEPOLIA = 'eip155:11155111';
const MAINNET = 'eip155:1';
const BITCOIN = 'bip122:000000000019d6689c085ae165831e93';
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const hex64 = (seed) => seed.repeat(64).slice(0, 64);
const TX_A = '0x' + hex64('a1');
const TX_B = '0x' + hex64('b2');
const TX_C = '0x' + hex64('c3');
const OP_1 = '0x' + hex64('d4');
const OP_2 = '0x' + hex64('e5');
const BTC_TX = hex64('9f');
const SOL_SIG = '5' + 'VERYLongBase58Signature'.replace(/[0OIl]/g, 'x') + '1'.repeat(40);
const fixedNow = () => new Date('2026-10-10T08:15:00.000Z');

// ---------------------------------------------------------------------------
console.log('Sanitizer');
// ---------------------------------------------------------------------------
{
  check('plain note kept', sanitizeNote('Rent for October').ok && sanitizeNote('Rent for October').note === 'Rent for October');
  check('surrounding whitespace trimmed', sanitizeNote('  lunch  ').note === 'lunch');
  check('newline and tab collapse to one space', sanitizeNote('line one\n\n\tline two').note === 'line one line two');
  check('C0 control removed', sanitizeNote('a\u0000b\u0007c').note === 'abc');
  check('C1 control removed', sanitizeNote('a\u0085b\u009Fc').note === 'abc',
    JSON.stringify(sanitizeNote('a\u0085b\u009Fc')));
  check('right-to-left override removed', sanitizeNote('pay‮gnp.exe').note === 'paygnp.exe');
  check('isolates and LRM/RLM removed', sanitizeNote('⁦a⁩‎b‏c؜').note === 'abc');
  check('zero-width space, word joiner and BOM removed', sanitizeNote('a​b⁠c﻿d').note === 'abcd');
  check('ZWJ kept (emoji sequences need it)', sanitizeNote('👩‍💻').note === '👩‍💻');
  check('NFC applied', sanitizeNote('é').note === 'é');
  check('empty after cleaning is valid and means "no note"', sanitizeNote(' ​\n ').ok && sanitizeNote(' ​\n ').note === '');
  check('280 code points accepted', sanitizeNote('x'.repeat(MAX_NOTE_LENGTH)).ok);
  const long = sanitizeNote('x'.repeat(MAX_NOTE_LENGTH + 1));
  check('281 code points refused with a sentence', !long.ok && long.error === 'A note can be at most 280 characters (this one is 281).', long.error);
  check('280 emoji (560 UTF-16 units) accepted: code points, not units', sanitizeNote('🐕'.repeat(280)).ok);
  check('281 emoji refused', !sanitizeNote('🐕'.repeat(281)).ok);
  check('non-string refused', !sanitizeNote(42).ok);
}

// ---------------------------------------------------------------------------
console.log('Ids');
// ---------------------------------------------------------------------------
{
  check('EVM hash lowercased', normalizeTxId(SEPOLIA, TX_A.toUpperCase().replace('0X', '0x')) === TX_A);
  check('EVM hash without 0x refused', normalizeTxId(SEPOLIA, TX_A.slice(2)) === null);
  check('short EVM hash refused', normalizeTxId(SEPOLIA, TX_A.slice(0, 60)) === null);
  check('Bitcoin txid lowercased', normalizeTxId(BITCOIN, BTC_TX.toUpperCase()) === BTC_TX);
  check('Bitcoin txid with 0x refused', normalizeTxId(BITCOIN, '0x' + BTC_TX) === null);
  check('Solana signature kept exactly (base58 is case-sensitive)', normalizeTxId(SOLANA, SOL_SIG) === SOL_SIG);
  check('Solana signature with a 0 refused (not base58)', normalizeTxId(SOLANA, SOL_SIG.replace('1', '0')) === null);
  check('unsupported namespace refused', normalizeNoteNetwork('cosmos:cosmoshub-4') === null && normalizeTxId('cosmos:cosmoshub-4', TX_A) === null);
  check('malformed network refused', normalizeNoteNetwork('eip155') === null && normalizeNoteNetwork('EIP155:1') === null);
  check('UserOperation hash only on EVM', normalizeUserOpHash(SEPOLIA, OP_1) === OP_1 && normalizeUserOpHash(BITCOIN, BTC_TX) === null);
}

// ---------------------------------------------------------------------------
console.log('Store basics');
// ---------------------------------------------------------------------------
{
  const store = memoryStore();
  const empty = await loadNotes(store);
  check('empty store: no notes, writable', empty.notes.length === 0 && empty.readOnly === false);
  const saved = await saveNote(SEPOLIA, { txid: TX_A.toUpperCase().replace('0X', '0x') }, '  Rent\nOctober ', { store, now: fixedNow });
  check('save returns the cleaned note under the normalized id',
    saved.text === 'Rent October' && saved.txid === TX_A && saved.userOpHash === null && saved.updatedAt === '2026-10-10T08:15:00.000Z');
  const raw = JSON.parse(store.map.get(TX_NOTES_KEY));
  check('stored under shiba-wallet.tx-notes.v1, version 1, per network, tx: key',
    TX_NOTES_KEY === 'shiba-wallet.tx-notes.v1' && raw.version === 1 &&
      JSON.stringify(raw.networks) === JSON.stringify({ [SEPOLIA]: { [`tx:${TX_A}`]: { text: 'Rent October', updatedAt: '2026-10-10T08:15:00.000Z' } } }));
  const book = await loadNotes(store);
  const index = indexNotes(book.notes);
  check('found by transaction id', findNote(index, SEPOLIA, TX_A)?.text === 'Rent October');
  check('found case-insensitively', findNote(index, SEPOLIA, TX_A.toUpperCase().replace('0X', '0x'))?.text === 'Rent October');
  check('not found on another network', findNote(index, MAINNET, TX_A) === null);
  await saveNote(SEPOLIA, { txid: TX_A }, 'Rent for October', { store });
  check('edit replaces the note', (await loadNotes(store)).notes.length === 1 && (await loadNotes(store)).notes[0].text === 'Rent for October');
  const removed = await saveNote(SEPOLIA, { txid: TX_A }, ' \n ', { store });
  check('saving an empty note removes it (and the empty network)',
    removed === null && JSON.stringify(JSON.parse(store.map.get(TX_NOTES_KEY)).networks) === '{}');
  check('too-long note refused, nothing written', (await rejects(() => saveNote(SEPOLIA, { txid: TX_A }, 'y'.repeat(281), { store })))?.startsWith('A note can be at most 280'));
  check('invalid id refused', (await rejects(() => saveNote(SEPOLIA, { txid: '0x1234' }, 'x', { store }))) === 'This transaction id is not valid on this network.');
  check('no id refused', (await rejects(() => saveNote(SEPOLIA, {}, 'x', { store }))) === 'A note needs a transaction id or a UserOperation hash.');
  check('unsupported network refused', (await rejects(() => saveNote('cosmos:cosmoshub-4', { txid: TX_A }, 'x', { store })))?.startsWith('Notes are not supported'));
  check('UserOperation hash on Bitcoin refused', (await rejects(() => saveNote(BITCOIN, { userOpHash: OP_1 }, 'x', { store }))) === 'This UserOperation hash is not valid on this network.');
  await saveNote(BITCOIN, { txid: BTC_TX }, 'BTC note', { store });
  await saveNote(SOLANA, { txid: SOL_SIG }, 'SOL note', { store });
  const idx2 = indexNotes((await loadNotes(store)).notes);
  check('Bitcoin and Solana notes', findNote(idx2, BITCOIN, BTC_TX)?.text === 'BTC note' && findNote(idx2, SOLANA, SOL_SIG)?.text === 'SOL note');

  // The write queue: many saves at once all land.
  const busy = memoryStore();
  const ids = Array.from({ length: 20 }, (_, i) => '0x' + i.toString(16).padStart(64, '0'));
  // A slow store makes every read-modify-write overlap without the queue.
  const slow = {
    ...busy,
    async getItem(key) {
      await new Promise((r) => setTimeout(r, 2));
      return busy.getItem(key);
    },
    async setItem(key, value) {
      await new Promise((r) => setTimeout(r, 2));
      return busy.setItem(key, value);
    },
  };
  await Promise.all(ids.map((id, i) => saveNote(SEPOLIA, { txid: id }, `note ${i}`, { store: slow })));
  check('20 concurrent saves: all 20 kept (one write queue per store)', (await loadNotes(slow)).notes.length === 20);
}

// ---------------------------------------------------------------------------
console.log('Key rule: UserOperation hash → bundle transaction');
// ---------------------------------------------------------------------------
{
  // (1) Saved before the receipt, linked when it arrives.
  const store = memoryStore();
  await saveNote(SEPOLIA, { userOpHash: OP_1 }, 'Paid Bob from the smart account', { store });
  let index = indexNotes((await loadNotes(store)).notes);
  check('before the link: Activity (bundle tx) does not see it by id alone', findNote(index, SEPOLIA, TX_B) === null);
  check('before the link: a decoded row carrying the operation finds it', findNote(index, SEPOLIA, TX_B, [OP_1])?.text === 'Paid Bob from the smart account');
  check('link moves it', (await linkUserOperation(SEPOLIA, OP_1, TX_B, store)) === 'moved');
  const raw = JSON.parse(store.map.get(TX_NOTES_KEY)).networks[SEPOLIA];
  check('stored under tx:<bundle hash> with the UserOperation hash kept; op: record gone',
    JSON.stringify(Object.keys(raw)) === JSON.stringify([`tx:${TX_B}`]) && raw[`tx:${TX_B}`].userOpHash === OP_1);
  index = indexNotes((await loadNotes(store)).notes);
  check('after the link: Activity finds it by the bundle transaction id', findNote(index, SEPOLIA, TX_B)?.text === 'Paid Bob from the smart account');
  check('a second link is a no-op', (await linkUserOperation(SEPOLIA, OP_1, TX_B, store)) === 'none');
  // The success screen still holds only the UserOperation hash: an edit then
  // updates the linked record instead of creating a second one.
  await saveNote(SEPOLIA, { userOpHash: OP_1 }, 'Paid Bob (edited)', { store });
  const after = (await loadNotes(store)).notes;
  check('edit by UserOperation hash after the link updates the linked note', after.length === 1 && after[0].txid === TX_B && after[0].text === 'Paid Bob (edited)');
  // An edit by transaction id keeps the UserOperation hash on the record.
  await saveNote(SEPOLIA, { txid: TX_B }, 'Paid Bob (edited twice)', { store });
  check('edit by transaction id keeps the UserOperation hash', (await loadNotes(store)).notes[0].userOpHash === OP_1);
  await saveNote(SEPOLIA, { userOpHash: OP_1 }, '', { store });
  check('removing by UserOperation hash removes the linked note', (await loadNotes(store)).notes.length === 0);

  // (2) Saved with both ids (receipt already in): one tx record.
  const s2 = memoryStore();
  await saveNote(SEPOLIA, { userOpHash: OP_2 }, 'first', { store: s2 });
  await saveNote(SEPOLIA, { txid: TX_C, userOpHash: OP_2 }, 'second', { store: s2 });
  const r2 = JSON.parse(s2.map.get(TX_NOTES_KEY)).networks[SEPOLIA];
  check('save with both ids moves the op: note to tx: (one record)', JSON.stringify(Object.keys(r2)) === JSON.stringify([`tx:${TX_C}`]) && r2[`tx:${TX_C}`].text === 'second');

  // (3) Collision: a note already exists under the transaction id.
  const s3 = memoryStore();
  await saveNote(SEPOLIA, { txid: TX_A }, 'written in Activity', { store: s3 });
  await saveNote(SEPOLIA, { userOpHash: OP_1 }, 'written on the success screen', { store: s3 });
  check('link onto an existing note keeps both', (await linkUserOperation(SEPOLIA, OP_1, TX_A, s3)) === 'kept-separate' && (await loadNotes(s3)).notes.length === 2);
  check('the transaction-id note is the one shown', findNote(indexNotes((await loadNotes(s3)).notes), SEPOLIA, TX_A, [OP_1])?.text === 'written in Activity');
  check('link with invalid ids rejects', (await rejects(() => linkUserOperation(SEPOLIA, '0x12', TX_A, s3))) !== null);
}

// ---------------------------------------------------------------------------
console.log('Damaged storage: read-only, Reset, wipe');
// ---------------------------------------------------------------------------
{
  const good = { text: 'kept', updatedAt: '2026-10-10T08:15:00.000Z' };
  async function readOnlyCase(name, text, expectNotes) {
    const store = memoryStore(text === undefined ? {} : { [TX_NOTES_KEY]: text });
    const book = await loadNotes(store);
    check(`${name}: read-only`, book.readOnly === true);
    check(`${name}: ${expectNotes} valid note(s) still shown`, book.notes.length === expectNotes, String(book.notes.length));
    const before = store.map.get(TX_NOTES_KEY);
    check(`${name}: save refused with the Reset sentence`, (await rejects(() => saveNote(SEPOLIA, { txid: TX_C }, 'new', { store }))) === NOTES_READ_ONLY_MESSAGE);
    check(`${name}: link reports read-only`, (await linkUserOperation(SEPOLIA, OP_1, TX_C, store)) === 'read-only');
    check(`${name}: nothing written`, store.map.get(TX_NOTES_KEY) === before);
    return store;
  }
  const doc = (networks, version = 1) => JSON.stringify({ version, networks });
  await readOnlyCase('bad JSON', '{"version":1,', 0);
  await readOnlyCase('unknown version', doc({ [SEPOLIA]: { [`tx:${TX_A}`]: good } }, 2), 0);
  await readOnlyCase('array instead of object', '[]', 0);
  await readOnlyCase('networks not an object', JSON.stringify({ version: 1, networks: [] }), 0);
  await readOnlyCase('unsanitized text (RLO) in one entry', doc({ [SEPOLIA]: { [`tx:${TX_A}`]: good, [`tx:${TX_B}`]: { ...good, text: 'a‮b' } } }), 1);
  await readOnlyCase('text over 280 code points', doc({ [SEPOLIA]: { [`tx:${TX_A}`]: good, [`tx:${TX_B}`]: { ...good, text: 'z'.repeat(281) } } }), 1);
  await readOnlyCase('empty text', doc({ [SEPOLIA]: { [`tx:${TX_A}`]: { ...good, text: '' } } }), 0);
  await readOnlyCase('uppercase id in the key', doc({ [SEPOLIA]: { [`tx:${TX_A.toUpperCase().replace('0X', '0x')}`]: good } }), 0);
  await readOnlyCase('unknown field', doc({ [SEPOLIA]: { [`tx:${TX_A}`]: { ...good, synced: true } } }), 0);
  await readOnlyCase('bad date', doc({ [SEPOLIA]: { [`tx:${TX_A}`]: { ...good, updatedAt: 'yesterday' } } }), 0);
  await readOnlyCase('op: record carrying a userOpHash field', doc({ [SEPOLIA]: { [`op:${OP_1}`]: { ...good, userOpHash: OP_1 } } }), 0);
  await readOnlyCase('unknown key prefix', doc({ [SEPOLIA]: { [`note:${TX_A}`]: good } }), 0);
  await readOnlyCase('unsupported network', doc({ 'cosmos:cosmoshub-4': {} }), 0);
  const throwing = {
    async getItem() {
      throw new Error('storage failed');
    },
    async setItem() {
      throw new Error('must not write');
    },
  };
  const tb = await loadNotes(throwing);
  check('storage read failure: read-only, no notes', tb.readOnly && tb.notes.length === 0);

  const damaged = memoryStore({ [TX_NOTES_KEY]: '{"version":1,' });
  await resetNotes(damaged);
  const reset = await loadNotes(damaged);
  check('Reset: empty and writable again', reset.notes.length === 0 && reset.readOnly === false);
  check('after Reset a save works', (await saveNote(SEPOLIA, { txid: TX_A }, 'fresh', { store: damaged }))?.text === 'fresh');

  await wipeTransactionNotes(damaged);
  check('wipe removes the key (removeItem)', !damaged.map.has(TX_NOTES_KEY));
  const noRemove = memoryStore({}, { withRemove: false });
  await saveNote(SEPOLIA, { txid: TX_A }, 'x', { store: noRemove });
  await wipeTransactionNotes(noRemove);
  check('wipe without removeItem leaves an empty store', (await loadNotes(noRemove)).notes.length === 0 && !(await loadNotes(noRemove)).readOnly);

  // MAX_NOTES: a new note beyond the bound is refused; an edit is not.
  const records = {};
  for (let i = 0; i < MAX_NOTES; i += 1) records[`tx:0x${i.toString(16).padStart(64, '0')}`] = good;
  const full = memoryStore({ [TX_NOTES_KEY]: doc({ [SEPOLIA]: records }) });
  check(`MAX_NOTES (${MAX_NOTES}): a new note refused`,
    (await rejects(() => saveNote(SEPOLIA, { txid: TX_A }, 'one more', { store: full })))?.startsWith(`This phone already keeps ${MAX_NOTES} transaction notes`));
  check('MAX_NOTES: editing an existing note still works',
    (await saveNote(SEPOLIA, { txid: '0x' + '0'.repeat(64) }, 'edited', { store: full }))?.text === 'edited');
}

// ---------------------------------------------------------------------------
console.log('CSV');
// ---------------------------------------------------------------------------
{
  check('plain field quoted', csvField('abc') === '"abc"');
  check('comma kept inside quotes', csvField('a,b') === '"a,b"');
  check('double quote doubled', csvField('say "hi"') === '"say ""hi"""');
  check('newline kept inside quotes', csvField('a\r\nb') === '"a\r\nb"');
  for (const lead of ['=', '+', '-', '@', '\t', '\r', '\n']) {
    check(`leading ${JSON.stringify(lead)} gets an apostrophe`, defuseFormula(`${lead}1+1`) === `'${lead}1+1`);
  }
  check('HYPERLINK formula defused and quoted', csvField('=HYPERLINK("http://x","y")') === '"\'=HYPERLINK(""http://x"",""y"")"');
  check('a formula char later in the text is left alone', defuseFormula('a=b') === 'a=b');
  check('document: CRLF after every row', csvDocument([['a', 'b'], ['c', 'd']]) === '"a","b"\r\n"c","d"\r\n');
  check('directionWord equals history.ts directionLabel',
    ['in', 'out', 'self'].every((d) => {
      const row = activityExportRows({
        network: SEPOLIA, networkLabel: 'Ethereum Sepolia', nativeSymbol: 'test ETH', nativeDecimals: 18,
        notes: indexNotes([]), explorerUrlFor: () => null,
        entries: [{ id: TX_A, timestamp: null, confirmed: true, direction: d }],
      })[0];
      return row[2] === directionLabel(d);
    }));
  check('date: ISO UTC without milliseconds', exportDate({ timestamp: 1760084100, confirmed: true }) === '2025-10-10T08:15:00Z');
  check('date: pending', exportDate({ timestamp: null, confirmed: false }) === 'pending');
  check('date: block only', exportDate({ timestamp: null, confirmed: true, blockHeight: 123 }) === 'block 123');
}

// ---------------------------------------------------------------------------
console.log('Export');
// ---------------------------------------------------------------------------
const ENTRIES = [
  // Native, 1 wei and a fee: exact strings.
  { id: TX_A, timestamp: 1760084100, confirmed: true, direction: 'out', amount: 1n, fee: 21000n * 1234567891n },
  // Token with exact amount (two entries of one transaction, uid differs).
  { id: TX_B, uid: `${TX_B}:0`, timestamp: 1760084000, confirmed: true, direction: 'in', assetSymbol: 'USDC', assetAmount: 1234567n, assetDecimals: 6 },
  { id: TX_B, uid: `${TX_B}:1`, timestamp: 1760084000, confirmed: true, direction: 'in', amount: 10n ** 18n + 5n },
  // Token without an exact amount: amount left empty.
  { id: TX_C, timestamp: null, confirmed: false, direction: 'self', assetSymbol: '=cmd|calc', failed: true },
];
async function exportFixture(mod = notes) {
  const store = memoryStore();
  await mod.saveNote(SEPOLIA, { txid: TX_A }, 'Rent, "October"', { store });
  await mod.saveNote(SEPOLIA, { txid: TX_B }, '=SUM(A1:A9)', { store });
  // A note the user wrote for a transaction NOT loaded on the screen.
  await mod.saveNote(SEPOLIA, { txid: '0x' + hex64('77') }, 'NOT LOADED secret note', { store });
  // A note saved under a UserOperation hash that the decoded row of TX_C carries.
  await mod.saveNote(SEPOLIA, { userOpHash: OP_1 }, '@via the operation', { store });
  const book = await mod.loadNotes(store);
  return {
    network: SEPOLIA,
    networkLabel: 'Ethereum Sepolia',
    entries: ENTRIES,
    nativeSymbol: 'test ETH',
    nativeDecimals: 18,
    notes: mod.indexNotes(book.notes),
    explorerUrlFor: (id) => `https://sepolia.etherscan.io/tx/${id}`,
    counterpartyFor: (id) => (id === TX_A ? '0x1111111111111111111111111111111111111111' : null),
    userOpHashesFor: (id) => (id === TX_C ? [OP_1] : []),
  };
}
{
  const input = await exportFixture();
  const rows = activityExportRows(input);
  check('one row per loaded entry, same order', rows.length === ENTRIES.length && rows.every((r, i) => r[8] === ENTRIES[i].id));
  check('header', JSON.stringify(ACTIVITY_CSV_HEADER) === JSON.stringify(['network', 'date (UTC)', 'direction', 'amount', 'asset', 'fee', 'fee asset', 'counterparty', 'transaction id', 'explorer URL', 'note']));
  check('every row has the header width', rows.every((r) => r.length === ACTIVITY_CSV_HEADER.length));
  check('network cell', rows[0][0] === 'Ethereum Sepolia (eip155:11155111)');
  check('1 wei is exact', rows[0][3] === '0.000000000000000001' && rows[0][4] === 'test ETH');
  check('fee exact with its asset', rows[0][5] === '0.000025925925711' && rows[0][6] === 'test ETH', `${rows[0][5]}`);
  check('token amount in its own decimals', rows[1][3] === '1.234567' && rows[1][4] === 'USDC' && rows[1][5] === '' && rows[1][6] === '');
  check('native amount above 1 exact', rows[2][3] === '1.000000000000000005');
  check('token without exact amount: amount empty, asset named', rows[3][3] === '' && rows[3][4] === '=cmd|calc');
  check('failed shown in direction', rows[3][2] === 'Self (failed)');
  check('pending date', rows[3][1] === 'pending');
  check('counterparty only where known', rows[0][7] === '0x1111111111111111111111111111111111111111' && rows[1][7] === '');
  check('explorer URL', rows[0][9] === `https://sepolia.etherscan.io/tx/${TX_A}`);
  check('notes on their rows (both entries of one transaction)', rows[0][10] === 'Rent, "October"' && rows[1][10] === '=SUM(A1:A9)' && rows[2][10] === '=SUM(A1:A9)');
  check('note found through the decoded row\'s UserOperation hash', rows[3][10] === '@via the operation');
  const csv = activityCsv(input);
  const lines = csv.split('\r\n');
  check('CSV: header + 4 rows + final CRLF', lines.length === 6 && lines[5] === '');
  check('CSV: the note of an unloaded transaction is absent', !csv.includes('NOT LOADED'));
  check('CSV: a note with a comma and quotes is quoted and doubled', lines[1].includes('"Rent, ""October"""'));
  check('CSV: a note starting with = is defused', lines[2].endsWith(',"\'=SUM(A1:A9)"'));
  check('CSV: a backend token symbol starting with = is defused', lines[4].includes('"\'=cmd|calc"'));
  check('CSV: a note starting with @ is defused', lines[4].endsWith(',"\'@via the operation"'));
  check('CSV: no float artefacts', !/e-\d|e\+\d/.test(csv));
  check('empty export: header only', activityCsv({ ...input, entries: [] }) === csvDocument([ACTIVITY_CSV_HEADER]));
  // 2026-10-11 pass, finding 2: a reverted incoming transfer received
  // nothing, so its amount is empty ("Received (failed)"); a failed sent row
  // keeps the attempted amount as before.
  const failedRows = activityExportRows({
    ...input,
    entries: [
      { id: TX_A, timestamp: 1760084100, confirmed: true, direction: 'in', amount: 3n * 10n ** 15n, failed: true },
      { id: TX_B, timestamp: 1760084000, confirmed: true, direction: 'in', assetSymbol: 'USDC', assetAmount: 5n, assetDecimals: 6, failed: true },
      { id: TX_C, timestamp: 1760083900, confirmed: true, direction: 'out', amount: 3n * 10n ** 15n, failed: true },
    ],
  });
  check('failed incoming: "Received (failed)", amount empty, asset named',
    failedRows[0][2] === 'Received (failed)' && failedRows[0][3] === '' && failedRows[0][4] === 'test ETH' &&
      failedRows[1][2] === 'Received (failed)' && failedRows[1][3] === '' && failedRows[1][4] === 'USDC');
  check('failed outgoing keeps its attempted amount ("Sent (failed)")', failedRows[2][2] === 'Sent (failed)' && failedRows[2][3] === '0.003');
  // Phase 23 item 8: a token row whose entry names its contract
  // (HistoryEntry.contract) names it in the asset cell; an entry without one
  // exports exactly as before (the rows above).
  const USDC_C = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
  const contractRows = activityExportRows({
    ...input,
    entries: [
      { id: TX_A, timestamp: 1760084100, confirmed: true, direction: 'in', assetSymbol: 'USDC', assetAmount: 1234567n, assetDecimals: 6, contract: USDC_C },
      { id: TX_B, timestamp: 1760084000, confirmed: true, direction: 'in', assetSymbol: 'PUNK', contract: USDC_C },
      { id: TX_C, timestamp: 1760083900, confirmed: true, direction: 'in', contract: USDC_C },
      { id: TX_C, timestamp: 1760083900, confirmed: true, direction: 'in', assetSymbol: '=cmd|calc', contract: USDC_C },
    ],
  });
  check('a token row names its contract after the symbol, the amount unchanged',
    contractRows[0][3] === '1.234567' && contractRows[0][4] === `USDC (contract ${USDC_C})`, contractRows[0][4]);
  check('…without an exact amount too (amount empty)', contractRows[1][3] === '' && contractRows[1][4] === `PUNK (contract ${USDC_C})`);
  check('…and a token with no symbol is named by its contract alone', contractRows[2][3] === '' && contractRows[2][4] === `contract ${USDC_C}`);
  check('…a symbol starting with = is still defused with the contract after it',
    csvField(contractRows[3][4]) === `"'=cmd|calc (contract ${USDC_C})"`);
  check('tokenAssetCell: no contract → the symbol alone, byte for byte', notes.tokenAssetCell('USDC', undefined) === 'USDC' && notes.tokenAssetCell('', undefined) === '');
  check('file name',
    activityExportFileName(SEPOLIA, '0x772e9f0A3B6f3b1F0c2e1C0D6dB34b7aE9cAF44F', new Date('2026-10-10T23:59:00Z')) ===
      'shiba-activity_eip155-11155111_0x772e-F44F_2026-10-10.csv');
  check('file name for Bitcoin uses only safe characters',
    /^shiba-activity_[A-Za-z0-9-]+_[A-Za-z0-9-]+_\d{4}-\d{2}-\d{2}\.csv$/.test(activityExportFileName(BITCOIN, 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')));
}

// ---------------------------------------------------------------------------
console.log('TransactionNoteField on every success view (source checks)');
// ---------------------------------------------------------------------------
// Phase 18 item 3: SendScreen's SuccessNoteField moved unchanged to
// src/components/TransactionNoteField.tsx and is rendered above "Done" on the
// Send, Swap and Sessions success views and on the WalletConnect sent view.
const readSrc = (rel) => readFileSync(join(HERE, '..', rel), 'utf8');
const FIELD = readSrc('src/components/TransactionNoteField.tsx');
const SEND = partsText(appSource, screenParts(appSource, 'Send'));
const SWAP = readSrc('src/screens/SwapScreen.tsx');
// The Swap screen's outcomes are mapped to its state in this hook; the views stay in the screen.
const SWAP_FLOW = readSrc('src/screens/swap/useSwapFlow.ts');
const SESSIONS = readSrc('src/screens/SessionsScreen.tsx');
// The approval sheet is read whole: its file and the files of its folder (wc-sheet-source.mjs).
const WC = wcSheetText();
/** The import of the field (it may share the line with the field's view helpers). */
const IMPORT_RE = (from) => new RegExp(`import \\{[^}]*\\bTransactionNoteField\\b[^}]*\\} from '${from.replace(/[./]/g, (c) => `\\${c}`)}';`);
const importsField = (src, from) => IMPORT_RE(from).test(src);
/** The text between `start` and the first `end` after it, or ''. */
/**
 * The opening tags of the scroll views `src` draws, in source order, as
 * { at, name }: the app's ScrollView drawn directly, or the shared Screen
 * piece (src/ui/Screen.tsx), which draws the app's ScrollView and passes
 * every property but its layout on to it, unchanged (check-ui-containers
 * shows that with mutants). The sweeps below read both.
 */
function scrollOpens(src) {
  return [...src.matchAll(/<(ScrollView|Screen)(?=[\s>/])/g)].map((m) => ({ at: m.index, name: m[1] }));
}
function between(src, start, end) {
  const a = src.indexOf(start);
  if (a < 0) return '';
  const b = src.indexOf(end, a);
  return b < 0 ? '' : src.slice(a, b + end.length);
}
/** True when `view` renders `render` and it comes before the view's Done button. */
function rendersBeforeDone(view, render, done = '<Button title="Done"') {
  const r = view.indexOf(render);
  const d = view.indexOf(done);
  return r >= 0 && d >= 0 && r < d;
}
function fieldOk(src) {
  return (
    src.includes('export function TransactionNoteField({') &&
    src.includes("import { closeNoteView, linkUserOperation, sanitizeNote, saveNote } from '../wallet/notes';") &&
    src.includes('saveNote(net, { txid: tx, userOpHash: op }, value)') &&
    src.includes('linkUserOperation(network, userOpHash, txid)') &&
    src.includes('useEffect(() => () => save(), [save]);') &&
    // The caption: the children of the shared text field, which draws them
    // in the field's label (src/ui/TextField.tsx, scripts/check-ui-fields.mjs).
    /<TextField\b[^]*?field=\{fieldLabel\('note', 'Note \(private, this phone only\)'\)\}[^]*?>\s*<T>Note \(private, this phone only\)<\/T>\s*<\/TextField>/.test(src) &&
    src.includes("{t('activity.note.privacy')}</Text>")
  );
}
function sendOk(src) {
  return (
    importsField(src, '../components/TransactionNoteField') &&
    !src.includes('function SuccessNoteField') &&
    !src.includes('SuccessNoteField') &&
    /<TransactionNoteField\s+network=\{endpoint\.network\.chainId\}\s+txid=\{aaResult\.txHash\}\s+userOpHash=\{aaResult\.userOpHash\}\s*\/>/.test(src) &&
    src.includes('<TransactionNoteField network={endpoint.network.chainId} txid={result.txid} userOpHash={null} />')
  );
}
function swapOk(src, flowSrc = SWAP_FLOW) {
  const aaView = between(src, "if (phase === 'success' && aaResult) {", '</Screen>');
  const eoaView = between(src, "if (phase === 'success' && result) {", '</Screen>');
  return (
    importsField(src, '../components/TransactionNoteField') &&
    rendersBeforeDone(aaView, '<TransactionNoteField network={sentNetwork} txid={aaResult.txHash} userOpHash={aaResult.userOpHash} />') &&
    rendersBeforeDone(eoaView, '<TransactionNoteField network={sentNetwork} txid={result.txid} userOpHash={null} />') &&
    // The network is captured when the swap is sent, before the success view shows.
    flowSrc.includes("setSentNetwork(evmChain.caip2);\n        setResult(outcome.result);") &&
    flowSrc.includes("setSentNetwork(evmChain.caip2);\n        setAaResult({ userOpHash, receiptState: 'pending', success: null, txHash: null });")
  );
}
function sessionsOk(src) {
  const view = between(src, "if (phase === 'progress' && progress) {", '</Screen>');
  const creations = src.match(/setProgress\(\{\s*kind:/g) ?? [];
  const withNetwork = src.match(/setProgress\(\{\s*kind:[^}]*?network: record\.chain,/g) ?? [];
  return (
    importsField(src, '../components/TransactionNoteField') &&
    /<TransactionNoteField\s+key=\{progress\.userOpHash\}\s+network=\{progress\.network\}\s+txid=\{progress\.txHash\}\s+userOpHash=\{progress\.userOpHash\}\s*\/>/.test(view) &&
    rendersBeforeDone(view, '<TransactionNoteField', 'title="Done"') &&
    creations.length >= 5 && withNetwork.length === creations.length
  );
}
function wcOk(src) {
  const view = between(src, 'export function WcSentView(', '</ScrollView>');
  return (
    // The sent view is in the sheet's folder (wc-approval-sheet/SentView.tsx), one level below the field's module.
    importsField(src, '../TransactionNoteField') &&
    /<TransactionNoteField\s+key=\{result\.key\}\s+network=\{result\.network\}\s+txid=\{result\.txid\}\s+userOpHash=\{result\.userOpHash\}\s*\/>/.test(view) &&
    rendersBeforeDone(view, '<TransactionNoteField', '<Button title="Done" onPress={() => dismissKeyboardThenClose(onDone)} />')
  );
}
// ---------------------------------------------------------------------------
console.log('One tap on Done saves the note and closes (emulator pass of 2026-10-11, finding F6)');
// ---------------------------------------------------------------------------
// React Native's default keyboardShouldPersistTaps ('never') swallows the
// first tap outside a focused field to dismiss the keyboard, so Done needed
// two taps while a note was being typed. Every view that renders the field
// now spreads NOTE_VIEW_SCROLL_PROPS ('handled') on its ScrollView and its
// Done handler dismisses the keyboard, then closes.
{
  const { closeNoteView } = await import('../src/wallet/notes.ts');
  const calls = [];
  closeNoteView(() => calls.push('dismiss keyboard'), () => calls.push('close'));
  check('closeNoteView: the keyboard is dismissed, then the view closes — in one call (one tap)',
    calls.join(',') === 'dismiss keyboard,close', calls);
  const fieldViewProps = (src) =>
    src.includes("export const NOTE_VIEW_SCROLL_PROPS = { keyboardShouldPersistTaps: 'handled' } as const;") &&
    /export function dismissKeyboardThenClose\(close: \(\) => void\): void \{\s*closeNoteView\(\(\) => Keyboard\.dismiss\(\), close\);\s*\}/.test(src);
  check('TransactionNoteField.tsx owns the scroll props (taps reach the buttons) and the Done helper (keyboard first, then close)', fieldViewProps(FIELD));
  check('…a field file whose scroll props keep the default is caught', !fieldViewProps(FIELD.replace("keyboardShouldPersistTaps: 'handled'", "keyboardShouldPersistTaps: 'never'")));
  const STAKING = readSrc('src/screens/StakingScreen.tsx');
  /**
   * Every view of `src` that renders <TransactionNoteField: the scroll view
   * (the app's ScrollView or the Screen piece) that opens it carries {...NOTE_VIEW_SCROLL_PROPS} and the Done button
   * after it calls dismissKeyboardThenClose. Returns the problems.
   */
  const oneTapProblems = (src, label) => {
    const problems = [];
    let at = src.indexOf('<TransactionNoteField');
    if (at < 0) problems.push(`${label}: no field`);
    while (at >= 0) {
      const before = scrollOpens(src).filter((o) => o.at <= at);
      const open = before.length === 0 ? -1 : before[before.length - 1].at;
      const openTag = open < 0 ? '' : src.slice(open, src.indexOf('>', open) + 1);
      if (!openTag.includes('{...NOTE_VIEW_SCROLL_PROPS}')) problems.push(`${label}: the ScrollView at ${open} keeps the default taps`);
      const done = src.indexOf('title="Done"', at);
      const doneEnd = src.indexOf('/>', done);
      const doneTag = done < 0 ? '' : src.slice(done, doneEnd);
      if (!/onPress=\{\(\) =>\s*dismissKeyboardThenClose\(/.test(doneTag)) problems.push(`${label}: Done at ${done} does not dismiss the keyboard first`);
      at = src.indexOf('<TransactionNoteField', at + 1);
    }
    return problems;
  };
  const views = [['Send', SEND], ['Swap', SWAP], ['Staking', STAKING], ['Sessions', SESSIONS], ['WalletConnect sent view', WC]];
  for (const [label, src] of views) {
    const problems = oneTapProblems(src, label);
    check(`${label}: every view with a note field passes taps through and closes with one tap on Done`, problems.length === 0, problems);
  }
  // The pre-fix sources (the scroll props and the Done helper removed) are caught.
  const undo = (src) =>
    src
      .replaceAll(' {...NOTE_VIEW_SCROLL_PROPS}', '')
      .replace(/onPress=\{\(\) =>\s*dismissKeyboardThenClose\(([\s\S]*?)\)\s*\}\s*\n(\s*)\/>/g, 'onPress={$1}\n$2/>');
  for (const [label, src] of views) {
    check(`…${label} without the scroll props or the Done helper is caught`, oneTapProblems(undo(src), label).length > 0);
  }

  // The same default swallowed the first tap on Review while the Lend
  // form's amount keyboard was open (emulator pass p28-emu4, finding 1, three
  // of three), as it had on the Bridge form (pass p28-emu3). The rule is now
  // swept over every screen and component: a ScrollView whose own JSX holds a
  // <TextInput or a <TextField (the shared piece that draws one) passes taps through ("handled", directly or through
  // NOTE_VIEW_SCROLL_PROPS). Settings is pinned by name because its fields
  // sit inside child components, which this lexical sweep cannot see.
  /** The opening tag that starts at `open`, braces respected (a `=>` inside a prop does not end it). */
  const openingTag = (src, open) => {
    let depth = 0;
    for (let i = open; i < src.length; i += 1) {
      const c = src[i];
      if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      else if (c === '>' && depth === 0) return src.slice(open, i + 1);
    }
    return '';
  };
  const persistsTaps = (tag) => tag.includes('keyboardShouldPersistTaps="handled"') || tag.includes('{...NOTE_VIEW_SCROLL_PROPS}');
  /** True when JSX source holds a text input: a TextInput, or the shared TextField that draws one. */
  const holdsInput = (body) => /<Text(Input|Field)\b/.test(body);
  /** The scroll views of `src` (ScrollView or Screen) that hold a text input and keep the default tap handling. */
  const swallowingScrollViews = (src, label) => {
    const problems = [];
    for (const { at: open, name } of scrollOpens(src)) {
      const tag = openingTag(src, open);
      const close = src.indexOf(`</${name}>`, open);
      const body = tag.endsWith('/>') || close < 0 ? '' : src.slice(open + tag.length, close);
      if (holdsInput(body) && !persistsTaps(tag)) problems.push(`${label}: line ${src.slice(0, open).split('\n').length}`);
    }
    return problems;
  };
  const uiFiles = ['src/screens', 'src/components'].flatMap((dir) =>
    // Folders too: a screen split into parts keeps them in src/screens/<name>/.
    readdirSync(join(HERE, '..', dir), { recursive: true }).filter((name) => name.endsWith('.tsx')).sort().map((name) => `${dir}/${name}`));
  const uiSources = uiFiles.map((rel) => [rel, readSrc(rel)]);
  const withInput = uiSources.filter(([, src]) => scrollOpens(src).length > 0 && holdsInput(src));
  check('…the sweep reads a TextField as a text input, and a plain <Text> as none (synthetic)',
    holdsInput('<TextField look={LOOK} theme={theme} field={f}>') && holdsInput('<TextInput value={v} />') && !holdsInput('<Text style={s}>a</Text>') && !holdsInput('<TextFieldLook />'));
  const swallowing = uiSources.flatMap(([rel, src]) => swallowingScrollViews(src, rel));
  check('every ScrollView that holds a text field passes taps through, so one tap reaches a button while the keyboard is open (the sweep reads at least 20 such files)',
    withInput.length >= 20 && swallowing.length === 0, { files: withInput.length, swallowing });
  const SETTINGS = readScreen(appSource, 'Settings', 'ScrollView');
  const settingsScroll = (src) => persistsTaps(openingTag(src, src.indexOf('<ScrollView\n      ref={scrollRef}')));
// Not a wiring pin (decided for an index of Settings): a field of Settings must take one tap while the keyboard
// is open. It reads the route's own scroll only, so an index that draws fields in a sub-screen must hold that
// sub-screen's scroll to the same rule (check-settings-split names the places).
  check('Settings: the screen\'s scroll view passes taps through (its fields are inside child components)', settingsScroll(SETTINGS));
  const FORM_TAGS = [
    ['src/screens/LendScreen.tsx', '<Screen key="lend-form" style={screenStyle(theme)} layout={confirmContent} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>'],
    ['src/screens/StakingScreen.tsx', '<Screen key="staking-form" style={screenStyle(theme)} layout={confirmContent} keyboardShouldPersistTaps="handled">'],
    ['src/screens/SolanaTokenSendScreen.tsx', '<Screen key="spl-send-form" style={screenStyle(theme)} layout={CONTENT} keyboardShouldPersistTaps="handled">'],
    ['src/screens/TokensScreen.tsx', '<Screen style={screenStyle(theme)} layout={CONTENT} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>'],
    ['src/screens/SolanaTokensScreen.tsx', '<Screen style={screenStyle(theme)} layout={CONTENT} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>'],
  ];
  for (const [rel, tag] of FORM_TAGS) {
    const src = readSrc(rel);
    check(`MUTANT (${rel} back on the default tap handling) is caught by the sweep`,
      src.includes(tag) && swallowingScrollViews(src.replace(tag, tag.replace(' keyboardShouldPersistTaps="handled"', '')), rel).length === 1);
  }
  // The mutant edits the opening tag that settingsScroll reads (the first scroll of Settings with a ref, in the
  // composed reading), not the first such attribute in the reading, which may belong to another sub-screen's scroll.
  const settingsScrollTag = openingTag(SETTINGS, SETTINGS.indexOf('<ScrollView\n      ref={scrollRef}'));
  check('MUTANT (Settings back on the default tap handling) is caught', settingsScrollTag.includes('      keyboardShouldPersistTaps="handled"\n') &&
    !settingsScroll(SETTINGS.replace(settingsScrollTag, settingsScrollTag.replace('      keyboardShouldPersistTaps="handled"\n', ''))));
  // Phase 29 item 4 (pass p29-B, iOS 26.5 Simulator): on these forms the
  // focused field stayed under the keyboard (and on Tokens a drag did not bring
  // it up). automaticallyAdjustKeyboardInsets (iOS only; React Native 0.86.3
  // ScrollView.d.ts 360; the reasons are on ImportKeyScreen.tsx) scrolls the
  // focused field above the keyboard and adds the keyboard's height as bottom
  // inset, so the button under the field is one drag away with the keyboard
  // open. Android's view config does not carry the prop.
  const KEYBOARD_INSET_FORMS = [
    ['src/screens/ImportKeyScreen.tsx', null],
    ['src/screens/TokensScreen.tsx', null],
    ['src/screens/SolanaTokensScreen.tsx', null],
    ['src/screens/LendScreen.tsx', '<Screen key="lend-form"'],
    ['src/screens/BridgeScreen.tsx', '<Screen key="bridge-form"'],
    ['src/screens/ContactsScreen.tsx', null],
    // Settings: the six sub-screens whose sections draw text fields, by their only scroll view or, where a ref to it is
    // declared (useRef<ScrollView>), by its opening tag (the index and the other sub-screens draw no field;
    // check-settings-split holds that).
    ['src/screens/settings/SettingsAccountsScreen.tsx', null],
    ['src/screens/settings/SettingsPrivacyScreen.tsx', '<ScrollView\n      ref={scrollRef}'],
    ['src/screens/settings/SettingsNetworksScreen.tsx', '<ScrollView\n      ref={scrollRef}'],
    ['src/screens/settings/SettingsSmartAccountScreen.tsx', null],
    ['src/screens/settings/SettingsConnectionsScreen.tsx', null],
    ['src/screens/settings/SettingsPricesScreen.tsx', '<ScrollView\n      ref={scrollRef}'],
  ];
  /** The opening tag of the form's scroll view: the one named, or the file's only scroll view (ScrollView or Screen). */
  const formScrollTag = (src, marker) => {
    if (marker === null) {
      const opens = scrollOpens(src);
      return opens.length === 1 ? openingTag(src, opens[0].at) : '';
    }
    return src.includes(marker) ? openingTag(src, src.indexOf(marker)) : '';
  };
  const insetsOn = (tag) => /\sautomaticallyAdjustKeyboardInsets(\s|>)/.test(tag) && !/automaticallyAdjustKeyboardInsets=\{false\}/.test(tag);
  const missingInsets = KEYBOARD_INSET_FORMS.filter(([rel, marker]) => !insetsOn(formScrollTag(readSrc(rel), marker))).map(([rel]) => rel);
  check('the forms seen with the field under the iOS keyboard (Import a private key, Tokens, Solana tokens, Lend, Bridge, Contacts, Settings) scroll the focused field above it (automaticallyAdjustKeyboardInsets)',
    missingInsets.length === 0, missingInsets);
  for (const [rel, marker] of KEYBOARD_INSET_FORMS) {
    const src = readSrc(rel);
    const tag = formScrollTag(src, marker);
    const mutated = src.replace(tag, tag.replace(/\s+automaticallyAdjustKeyboardInsets(?=\s|>)/, ''));
    check(`MUTANT (${rel} without automaticallyAdjustKeyboardInsets) is caught`, tag !== '' && mutated !== src && !insetsOn(formScrollTag(mutated, marker)));
  }
  check('the sweep reads a tag whose props hold an arrow function to its real end (the Name screen\'s scroll view)',
    persistsTaps(openingTag(readSrc('src/screens/HandleScreen.tsx'), readSrc('src/screens/HandleScreen.tsx').indexOf('<Screen\n      key="handle-main"'))));
}

check('the moved field: saves through notes.ts, links a UserOperation note, saves on unmount, shows the privacy line', fieldOk(FIELD));
// wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
check('wiring: Send: imports the moved field and renders it on both success views (no local copy left)', sendOk(SEND));
check('Swap: the field above "Done" on both success views, with the network captured at sending', swapOk(SWAP));
check('Sessions: the field above "Done" on the progress view (install, revoke, test, payment), every progress record carrying its record\'s chain', sessionsOk(SESSIONS));
check('WalletConnect: the sent view renders the field above "Done"', wcOk(WC));
check('mutant: a Swap AA view that drops the UserOperation hash is caught',
  !swapOk(SWAP.replace('txid={aaResult.txHash} userOpHash={aaResult.userOpHash} />', 'txid={aaResult.txHash} userOpHash={null} />')));
check('mutant: the field placed after "Done" on the Swap view is caught',
  !swapOk(SWAP.replace(
    "        {sentNetwork ? <TransactionNoteField network={sentNetwork} txid={result.txid} userOpHash={null} /> : null}\n        <Button title=\"Done\" onPress={() => dismissKeyboardThenClose(() => navigation.popToTop())} />",
    "        <Button title=\"Done\" onPress={() => dismissKeyboardThenClose(() => navigation.popToTop())} />\n        {sentNetwork ? <TransactionNoteField network={sentNetwork} txid={result.txid} userOpHash={null} /> : null}")));
check('mutant: the Swap network not captured before the regular swap\'s result is caught',
  SWAP_FLOW.includes('        setSentNetwork(evmChain.caip2);\n        setResult(outcome.result);') &&
    !swapOk(SWAP, SWAP_FLOW.replace('        setSentNetwork(evmChain.caip2);\n        setResult(outcome.result);', '        setResult(outcome.result);')));
check('mutant: the Swap network not captured before the smart-account result is caught',
  !swapOk(SWAP, SWAP_FLOW.replace("        setSentNetwork(evmChain.caip2);\n        setAaResult({ userOpHash,", '        setAaResult({ userOpHash,')));
check('mutant: a Sessions progress record without its network is caught',
  !sessionsOk(SESSIONS.replace("setProgress({ kind: 'test', network: record.chain,", "setProgress({ kind: 'test',")));
check('mutant: the Sessions render removed is caught', !sessionsOk(SESSIONS.replace(/<TransactionNoteField[\s\S]*?\/>/, '')));
check('mutant: the WalletConnect render removed is caught', !wcOk(WC.replace(/<TransactionNoteField[\s\S]*?\/>/, '')));
// wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
check('wiring: mutant: SendScreen keeping its own copy is caught', !sendOk(SEND + '\nfunction SuccessNoteField() {}\n'));

// The key rule on those paths: the field saves with the hashes it has at
// that moment. A smart-account note is first saved under the UserOperation
// hash (no bundle transaction yet), moved when the bundle hash arrives, and
// a later save with both hashes updates the moved note instead of creating
// a second one. A WalletConnect batch (ERC-5792) learns its bundle hash on
// the sent view only if the receipt arrives while the view is open (the
// provider waits up to two minutes after answering the dApp); otherwise
// Activity still finds the note through the row's decoded UserOperation
// hash.
{
  const store = memoryStore();
  await saveNote(SEPOLIA, { txid: null, userOpHash: OP_1 }, 'swap via smart account', { store });
  let book = (await loadNotes(store)).notes;
  check('userOpHash-first: stored under the UserOperation hash only', book.length === 1 && book[0].txid === null && book[0].userOpHash === OP_1);
  check('…found by Activity through the decoded row\'s UserOperation hash before linking',
    findNote(indexNotes(book), SEPOLIA, TX_C, [OP_1])?.text === 'swap via smart account');
  check('…link when the bundle hash arrives', (await linkUserOperation(SEPOLIA, OP_1, TX_C, store)) === 'moved');
  await saveNote(SEPOLIA, { txid: TX_C, userOpHash: OP_1 }, 'swap via smart account, edited', { store });
  book = (await loadNotes(store)).notes;
  check('…a later save with both hashes updates the moved note (one note, under the transaction, keeping the hash)',
    book.length === 1 && book[0].txid === TX_C && book[0].userOpHash === OP_1 && book[0].text === 'swap via smart account, edited');
  await saveNote(SEPOLIA, { txid: null, userOpHash: OP_1 }, 'saved again before the field saw the hash', { store });
  book = (await loadNotes(store)).notes;
  check('…a save with only the UserOperation hash after the link updates the linked note (no second record)',
    book.length === 1 && book[0].txid === TX_C && book[0].text === 'saved again before the field saw the hash');
  const batch = memoryStore();
  await saveNote(SEPOLIA, { txid: null, userOpHash: OP_2 }, 'batch from a dApp', { store: batch });
  check('WalletConnect batch: the note stays under the UserOperation hash and Activity finds it through the decoded row',
    findNote(indexNotes((await loadNotes(batch)).notes), SEPOLIA, TX_A, [OP_2])?.text === 'batch from a dApp' &&
      findNote(indexNotes((await loadNotes(batch)).notes), SEPOLIA, TX_A) === null);
}

// ---------------------------------------------------------------------------
console.log('The privacy line names the records backup (phase 22 polish)');
// ---------------------------------------------------------------------------
const NOTE_PRIVACY_EXPECTED =
  'Notes are kept on this phone and are not sent anywhere. They are deleted when the wallet is wiped. ' +
  'A records backup (Settings → Accounts and backup → Records backup) includes them, and your recovery phrase restores them from it. ' +
  'Hide amounts does not hide them.';
const privacyLineOk = (line) => line === NOTE_PRIVACY_EXPECTED && !/not backed up/.test(line);
check("the privacy line ('activity.note.privacy'), exactly: not sent anywhere, deleted with the wallet, included in the records backup the phrase restores",
  privacyLineOk(translateIn('en', 'activity.note.privacy')));
{
  // …and what it says is true: the records backup is the Settings section of
  // that name, and it carries the transaction-notes key.
  const rb = readFileSync(join(HERE, '..', 'src', 'wallet', 'records-backup.ts'), 'utf8');
  const rbSection = readFileSync(join(HERE, '..', 'src', 'screens', 'RecordsBackupSection.tsx'), 'utf8');
  const settingsSrc = readScreen(appSource, 'Settings', 'ScrollView');
  check('…the records backup is a Settings section titled "Records backup" and includes the transaction notes',
    translateIn('en', 'settings.section.recordsBackup') === 'Records backup' && rbSection.includes("{t('settings.section.recordsBackup')}</Text>") &&
      rb.includes('notes: STORE_KEYS.txNotes.name,') &&
      rb.includes("notes: 'Transaction notes',") && settingsSrc.includes('<RecordsBackupSection />'));
}

// ---------------------------------------------------------------------------
console.log('Gains report (phase 25 item 3): the CSV rules it shares with the activity export');
// ---------------------------------------------------------------------------
// The figures and rows themselves are pinned in check-pnl (with the engine's
// results); here, the file's shape: the column header, the shared quoting
// and defusal, a gap result's rows, the file name and the shared MIME type.
const GAP_RESULT = {
  kind: 'gap',
  reasons: ['Profit and loss cannot be worked out for ETH: the current balance could not be read. Pull down to try again.', '=SUM(A1:A9) is not a reason'],
  notes: ['A "quoted" note.'],
};
const GAINS_INPUT = {
  result: GAP_RESULT, asset: { priceId: 'eip155:1/slip44:60', symbol: 'ETH', decimals: 18 }, network: 'eip155:1', networkLabel: 'Ethereum',
  account: '0x0000000000000000000000000000000000000001', smartAccount: null, prices: { status: 'not-requested' }, entriesLoaded: 0, hasMore: false,
  nowMs: Date.UTC(2026, 10, 8, 12, 0, 0),
};
const gainsHeaderOk = (mod) => JSON.stringify(mod.GAINS_CSV_HEADER) === JSON.stringify(['section', 'item', 'date (UTC)', 'asset', 'direction', 'amount',
  'price (US dollars per whole unit)', 'price point time (UTC)', 'price point distance', 'value (US dollars)', 'average cost before the sale (US dollars per whole unit)',
  'realised profit or loss (US dollars)', 'transaction id', 'text']) && mod.gainsReportRows(GAINS_INPUT).every((r) => r.length === 14);
const gainsDirOk = (mod) => mod.GAINS_EXPORT_DIRECTORY === 'gains-export' && mod.GAINS_EXPORT_DIRECTORY !== mod.ACTIVITY_EXPORT_DIRECTORY;
{
  check('gains: the column header, exactly 14 columns in order, and every row 14 fields', gainsHeaderOk(notes));
  const doc = notes.gainsCsv(GAINS_INPUT);
  check('gains: the document is csvDocument of the header and the rows (the same quoting, defusal and CRLF as the activity export)',
    doc === csvDocument([notes.GAINS_CSV_HEADER, ...notes.gainsReportRows(GAINS_INPUT)]) && doc.endsWith('\r\n'));
  check('gains: a gap row starting with "=" is defused, a quote in a note is doubled',
    doc.includes('"gap","Gap","","","","","","","","","","","","\'=SUM(A1:A9) is not a reason"') && doc.includes('"note","Note","","","","","","","","","","","","A ""quoted"" note."'));
  check('gains: a gap report has a gap row per reason, no transaction or summary row, and every row 14 fields',
    notes.gainsReportRows(GAINS_INPUT).filter((r) => r[0] === 'gap').length === 2 &&
      !notes.gainsReportRows(GAINS_INPUT).some((r) => r[0] === 'transaction' || r[0] === 'summary') &&
      notes.gainsReportRows(GAINS_INPUT).every((r) => r.length === 14));
  check('gains: the file name, the export directory, and the activity CSV’s MIME type and UTI (shared, not copied)',
    notes.gainsExportFileName('eip155:1', { symbol: 'ETH' }, new Date(GAINS_INPUT.nowMs)) === 'shiba-gains_eip155-1_ETH_2026-11-08.csv' &&
      gainsDirOk(notes) &&
      notes.ACTIVITY_CSV_MIME_TYPE === 'text/csv' && notes.ACTIVITY_CSV_UTI === 'public.comma-separated-values-text');
  check('gains: the time row is ISO UTC', notes.gainsReportRows(GAINS_INPUT).find((r) => r[1] === 'Worked out')[2] === '2026-11-08T12:00:00Z');
}

// ---------------------------------------------------------------------------
console.log('Mutation checks');
// ---------------------------------------------------------------------------
const MUTANT_DIR = join(HERE, `.mutants-notes-${process.pid}`);
let mutantCount = 0;
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
async function importMutant(from, to, relPath = 'src/wallet/notes.ts') {
  const original = readFileSync(join(HERE, '..', relPath), 'utf8');
  if (!original.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
  const source = original.replace(from, to);
  const originalDir = dirname(join(HERE, '..', relPath));
  const rewritten = source.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(originalDir, spec)).href}'`);
  mkdirSync(MUTANT_DIR, { recursive: true });
  mutantCount += 1;
  const file = join(MUTANT_DIR, `m${mutantCount}-${relPath.split('/').pop()}`);
  writeFileSync(file, rewritten);
  return import(pathToFileURL(file).href);
}
{
  // 1. Sanitizer removed: control and bidi characters survive.
  const m1 = await importMutant(
    "const cleaned = sanitizeDisplayName(raw.replace(/[\\t\\n\\v\\f\\r]/g, ' '), Number.MAX_SAFE_INTEGER, 'note');\n  const note = cleaned.ok ? cleaned.name : '';",
    "const note = raw;",
  );
  check('mutant (sanitizer removed) is caught', m1.sanitizeNote('pay‮gnp.exe').note !== 'paygnp.exe');

  // 2. Formula defusal removed.
  const m2 = await importMutant('return FORMULA_START_RE.test(value) ? `\'${value}` : value;', 'return value;');
  const csv2 = m2.activityCsv(await exportFixture(m2));
  check('mutant (formula defusal removed) is caught', csv2.includes(',"=SUM(A1:A9)"') && !csv2.includes('"\'=SUM'));

  // 3. Notes synced into the export when the user did not load them.
  const m3 = await importMutant(
    'return csvDocument([ACTIVITY_CSV_HEADER, ...activityExportRows(input)]);',
    "return csvDocument([ACTIVITY_CSV_HEADER, ...activityExportRows(input), ...[...input.notes.byTx.values()].map((n) => ['', '', '', '', '', '', '', '', n.txid ?? '', '', n.text])]);",
  );
  const csv3 = m3.activityCsv(await exportFixture(m3));
  check('mutant (unloaded notes added to the export) is caught', csv3.includes('NOT LOADED') && csv3.split('\r\n').length !== 6);

  // 4. Read-only rule removed: a damaged entry is silently dropped on write.
  const m4 = await importMutant(
    "if (read.state === 'unreadable' || (read.state === 'ok' && read.dropped > 0)) {",
    "if (read.state === 'unreadable') {",
  );
  const damaged = memoryStore({
    [TX_NOTES_KEY]: JSON.stringify({ version: 1, networks: { [SEPOLIA]: { [`tx:${TX_A}`]: { text: 'a‮b', updatedAt: '2026-10-10T08:15:00.000Z' } } } }),
  });
  const m4error = await rejects(() => m4.saveNote(SEPOLIA, { txid: TX_B }, 'x', { store: damaged }));
  check('mutant (writes allowed on a damaged store) is caught', m4error === null);

  // 5. The link does not move the note: Activity cannot find it by the bundle hash.
  const m5 = await importMutant("delete records[`op:${hash}`];\n    await writeRaw(loaded.raw, store);\n    return 'moved' as const;", "return 'moved' as const;");
  const s5 = memoryStore();
  await m5.saveNote(SEPOLIA, { userOpHash: OP_1 }, 'op note', { store: s5 });
  await m5.linkUserOperation(SEPOLIA, OP_1, TX_B, s5);
  check('mutant (link that does not move) is caught', m5.findNote(m5.indexNotes((await m5.loadNotes(s5)).notes), SEPOLIA, TX_B) === null);

  // 6. The old privacy line ("not backed up by your recovery phrase") back, in
  // the string table's English entry, where the line lives.
  const m6 = await importMutant(
    "  'activity.note.privacy': 'Notes are kept on this phone and are not sent anywhere. They are deleted when the wallet is wiped. A records backup (Settings → Accounts and backup → Records backup) includes them, and your recovery phrase restores them from it. Hide amounts does not hide them.',",
    "  'activity.note.privacy': 'Notes are kept only on this phone. They are not sent anywhere, not backed up by your recovery phrase and are deleted when the wallet is wiped. Hide amounts does not hide them.',",
    'src/i18n/en.ts',
  );
  check('mutant (the old line saying notes are not backed up by the phrase) is caught', !privacyLineOk(m6.en['activity.note.privacy']));

  // 7. An entry without a contract (old-shaped) exported differently.
  const m7 = await importMutant('  if (contract === undefined) return symbol;\n', '');
  const rows7 = m7.activityExportRows(await exportFixture(m7));
  check('mutant (old-shaped token rows changed by the contract rule) is caught', rows7[1][4] !== 'USDC');

  // 8. The contract left out of the asset cell.
  const m8 = await importMutant("  return symbol === '' ? `${word} ${contract}` : `${symbol} (${word} ${contract})`;", '  return symbol;');
  const rows8 = m8.activityExportRows({ ...(await exportFixture(m8)), entries: [{ id: TX_A, timestamp: 1, confirmed: true, direction: 'in', assetSymbol: 'USDC', assetAmount: 1n, assetDecimals: 6, contract: '0x' + 'ab'.repeat(20) }] });
  check('mutant (the contract dropped from the asset cell) is caught', rows8[0][4] === 'USDC');

  // 9 and 10 (pass p24-unblock finding 2): a Solana token row names its MINT, and the per-entry counterparty wins.
  const solanaInput = (m) => ({
    network: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
    networkLabel: 'Solana devnet',
    entries: [
      { id: 'sig1', uid: 'sig1:token:M', timestamp: 1, confirmed: true, direction: 'out', assetSymbol: 'USDC', assetAmount: 1_000_000n, assetDecimals: 6, contract: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', counterparty: '9WMgKdmRJBZy8WQ6Q9T6VjJN4wyT9jQenDvfvLFe471n' },
      { id: 'sig1', uid: 'sig1:native', timestamp: 1, confirmed: true, direction: 'out', amount: 1_488_440n, fee: 5000n },
    ],
    nativeSymbol: 'test SOL',
    nativeDecimals: 9,
    notes: m.indexNotes([]),
    explorerUrlFor: () => null,
    counterpartyFor: () => 'from-the-transaction-id',
    counterpartyOf: (e) => (e.contract !== undefined ? e.counterparty ?? null : null),
    tokenIdWord: 'mint',
  });
  const solRows = notes.activityExportRows(solanaInput(notes));
  check('p24-unblock: a Solana token row names its mint (not "contract") and takes the entry\'s own counterparty; its rent row has none',
    solRows[0][4] === 'USDC (mint 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU)' && solRows[0][7] === '9WMgKdmRJBZy8WQ6Q9T6VjJN4wyT9jQenDvfvLFe471n' &&
      solRows[1][4] === 'test SOL' && solRows[1][7] === '' && notes.tokenAssetCell('', 'M1', 'mint') === 'mint M1' &&
      notes.tokenAssetCell('USDC', '0xab') === 'USDC (contract 0xab)');
  const m9 = await importMutant("      (input.counterpartyOf ? input.counterpartyOf(entry) : input.counterpartyFor?.(entry.id)) ?? '',", "      input.counterpartyFor?.(entry.id) ?? '',");
  check('mutant (the per-entry counterparty ignored) is caught', m9.activityExportRows(solanaInput(m9))[0][7] === 'from-the-transaction-id');
  const m10 = await importMutant("export function tokenAssetCell(symbol: string, contract: string | undefined, word: 'contract' | 'mint' = 'contract'): string {", "export function tokenAssetCell(symbol: string, contract: string | undefined, _word: 'contract' | 'mint' = 'contract', word = 'contract'): string {");
  check('mutant (the mint called a contract) is caught', m10.activityExportRows(solanaInput(m10))[0][4].includes('(contract '));
  const m11 = await importMutant("  'realised profit or loss (US dollars)',\n", '');
  check('mutant (a gains column dropped) is caught', !gainsHeaderOk(m11));
  const m12 = await importMutant("export const GAINS_EXPORT_DIRECTORY = 'gains-export';", "export const GAINS_EXPORT_DIRECTORY = ACTIVITY_EXPORT_DIRECTORY;");
  check('mutant (the gains file written to the activity export\'s directory, whose next export would sweep it) is caught', !gainsDirOk(m12));
}

// Phase 28 item 2 (Bitcoin signet): a note on a signet transaction is filed under signet's id (the Send screen saves it
// under endpoint.network.chainId; Activity looks it up through activitySlotNetwork) and the CSV file name carries it.
{
  const SOLACT = await import('../src/wallet/solana-activity.ts');
  const SIGNET = 'bip122:00000008819873e925422c1ff0f99f7c';
  const BTC = 'bip122:000000000019d6689c085ae165831e93';
  const net = (on) => SOLACT.activitySlotNetwork(BTC, { evmSlot: false, evmCaip2: 'eip155:1', solanaDevnet: false, bitcoinSignet: on });
  check('phase 28: the Bitcoin slot\'s notes and CSV network are signet\'s id with the switch on, mainnet\'s with it off',
    net(true) === SIGNET && net(false) === BTC && notes.normalizeTxId(SIGNET, 'cd'.repeat(32)) === 'cd'.repeat(32));
  check('phase 28: the CSV file name names signet\'s id',
    notes.activityExportFileName(net(true), 'tb1qexample', new Date('2026-11-16T00:00:00Z')).startsWith('shiba-activity_bip122-00000008819873e925422c1ff0f99f7c_'));
}

// ---------------------------------------------------------------------------
console.log('The focused field stays visible when the Android keyboard opens (slice p29-O)');
// ---------------------------------------------------------------------------
// Pass p29-emu2 found the focused field just below the visible area, behind
// the TESTNET banner, in 11 of 19 forms in Expo Go on the Android emulator.
// Slice p29-O measured why (src/components/keyboard-reveal.ts): Android's own
// scroll to the focused field is computed against a first, too tall height of
// the scroll view and is not corrected at the second. Every screen and
// component now takes ScrollView from src/components/ScrollView.tsx, which on
// Android scrolls the focused field back into view once the layout has
// settled, and on iOS is React Native's ScrollView itself.
{
  const reveal = await import('../src/components/keyboard-reveal.ts');
  const { keyboardRevealOffset, KEYBOARD_REVEAL_MARGIN, KEYBOARD_SETTLE_MS } = reveal;
  // Measured on the emulator (slice p29-O): Settings → "New account name",
  // Gboard's text keyboard open, before the correction. The scroll view's
  // visible height was 420.57 dp, but the field's bottom sat 56 dp (the
  // header's 147 px) below it.
  const SETTINGS_MEASURED = { fieldTop: 736.7619, fieldHeight: 41.9048, fieldWindowTop: 490.6665, viewportWindowTop: 56, viewportHeight: 420.5714 };
  const near = (a, b) => typeof a === 'number' && Math.abs(a - b) < 0.01;
  const revealOk = (fn) =>
    // The measured case: scrolled so the field ends one margin above the bottom.
    near(fn(SETTINGS_MEASURED), 736.7619 + 41.9048 + KEYBOARD_REVEAL_MARGIN - 420.5714) &&
    // The field flush with the bottom (Android placed it right): left alone.
    fn({ ...SETTINGS_MEASURED, fieldWindowTop: 56 + 420.5714 - 41.9048 }) === null &&
    // One dp hidden is still hidden.
    fn({ ...SETTINGS_MEASURED, fieldWindowTop: 56 + 420.5714 - 41.9048 + 1 }) !== null &&
    // A field above the visible area: brought down to one margin below its top.
    near(fn({ ...SETTINGS_MEASURED, fieldWindowTop: 20 }), 736.7619 - KEYBOARD_REVEAL_MARGIN) &&
    // A field taller than the visible area: its top shown, not its bottom.
    near(fn({ ...SETTINGS_MEASURED, fieldHeight: 500, fieldWindowTop: 400 }), 736.7619 - KEYBOARD_REVEAL_MARGIN) &&
    // Nonsense measurements do nothing.
    fn({ ...SETTINGS_MEASURED, viewportHeight: 0 }) === null && fn({ ...SETTINGS_MEASURED, fieldTop: Number.NaN }) === null;
  check('keyboardRevealOffset: the measured Settings case scrolls the field one margin above the bottom; a visible field is left alone; above, too tall and nonsense handled',
    revealOk(keyboardRevealOffset));
  check('the wait outlasts Android\'s own 250 ms smooth scroll, and the margin is small', KEYBOARD_SETTLE_MS > 250 && KEYBOARD_SETTLE_MS <= 600 && KEYBOARD_REVEAL_MARGIN > 0 && KEYBOARD_REVEAL_MARGIN <= 16);
  // In-suite mutants of the pure function.
  const REVEAL_PATH = join(HERE, '..', 'src/components/keyboard-reveal.ts');
  const revealMutant = async (from, to) => {
    const original = readFileSync(REVEAL_PATH, 'utf8');
    if (!original.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
    mkdirSync(MUTANT_DIR, { recursive: true });
    mutantCount += 1;
    const file = join(MUTANT_DIR, `m${mutantCount}-keyboard-reveal.ts`);
    writeFileSync(file, original.replace(from, to));
    return import(pathToFileURL(file).href);
  };
  const r1 = await revealMutant('const scrolled = m.fieldTop - (m.fieldWindowTop - m.viewportWindowTop);', 'const scrolled = m.fieldTop - m.fieldWindowTop;');
  check('mutant (the scroll view\'s own position on screen ignored) is caught', !revealOk(r1.keyboardRevealOffset));
  const r2 = await revealMutant('if (!hiddenBelow && !hiddenAbove) return null;', 'if (!hiddenAbove) return null;');
  check('mutant (a field hidden below the visible area left alone: the defect of pass p29-emu2) is caught', !revealOk(r2.keyboardRevealOffset));
  const r3 = await revealMutant('return fieldBottom + KEYBOARD_REVEAL_MARGIN - m.viewportHeight;', 'return fieldBottom - m.viewportHeight - 56;');
  check('mutant (scrolled against a height that still counts the header, as Android does) is caught', !revealOk(r3.keyboardRevealOffset));

  // The component: Android gets the addition, iOS gets React Native's own.
  const COMPONENT = readSrc('src/components/ScrollView.tsx');
  const componentOk = (src) =>
    /export const ScrollView: typeof NativeScrollView =\s*Platform\.OS === 'android' \? \(AndroidScrollView as unknown as typeof NativeScrollView\) : NativeScrollView;/.test(src) &&
    /import \{[^}]*\bScrollView as NativeScrollView\b[^}]*\} from 'react-native';/.test(src) &&
    // The caller's own onLayout still runs, then a focused field schedules the check.
    /onLayout\?\.\(event\);\s*if \(TextInput\.State\.currentlyFocusedInput\(\) == null\) return;\s*if \(timer\.current\) clearTimeout\(timer\.current\);\s*timer\.current = setTimeout\(revealFocusedField, KEYBOARD_SETTLE_MS\);/.test(src) &&
    /<NativeScrollView \{\.\.\.props\} ref=\{setRef\} onLayout=\{handleLayout\} \/>/.test(src) &&
    // Measured against this scroll view (a failure means the field is elsewhere), then scrolled only when needed.
    /field\.measureLayout\(\s*host,/.test(src) &&
    /const y = keyboardRevealOffset\(\{ fieldTop, fieldHeight, fieldWindowTop, viewportWindowTop, viewportHeight \}\);\s*if \(y !== null\) view\.scrollTo\(\{ y, animated: true \}\);/.test(src) &&
    !/console\.log/.test(src);
  check('ScrollView.tsx: React Native\'s ScrollView on iOS; on Android the same, plus the check after each layout change while a field has focus', componentOk(COMPONENT));
  check('mutant (the addition on iOS too) is caught',
    !componentOk(COMPONENT.replace("Platform.OS === 'android' ? (AndroidScrollView", "Platform.OS !== 'web' ? (AndroidScrollView")));
  check('mutant (the addition never used: React Native\'s ScrollView on Android as well) is caught',
    !componentOk(COMPONENT.replace("Platform.OS === 'android' ? (AndroidScrollView as unknown as typeof NativeScrollView) : NativeScrollView", 'NativeScrollView')));
  check('mutant (the caller\'s onLayout swallowed) is caught', !componentOk(COMPONENT.replace('      onLayout?.(event);\n', '')));
  check('mutant (the result ignored: never scrolls) is caught', !componentOk(COMPONENT.replace('if (y !== null) view.scrollTo({ y, animated: true });', 'void y;')));

  // The sweep: nothing in the app takes ScrollView from react-native directly.
  // The screens' and components' folders too (a screen split into parts keeps them in src/screens/<name>/); src itself
  // only at its top level, as before. The shared pieces' folder (src/ui) is
  // read too: most screens draw their scroll view through its Screen piece.
  const appSources = ['App.tsx', ...[['src/screens', true], ['src/components', true], ['src/ui', true], ['src', false]].flatMap(([dir, recursive]) =>
    readdirSync(join(HERE, '..', dir), { recursive }).filter((name) => /\.tsx?$/.test(name)).sort().map((name) => `${dir}/${name}`))];
  const RN_IMPORT = /import\s+(type\s+)?\{([^}]*)\}\s+from\s+'react-native';/g;
  /**
   * Files that take ScrollView from react-native, render <ScrollView without
   * the app's import, or render <Screen without importing the shared piece
   * (src/ui/Screen.tsx, which draws the app's ScrollView).
   */
  const directScrollViews = (sources) => sources.flatMap(([rel, src]) => {
    if (rel === 'src/components/ScrollView.tsx') return [];
    const problems = [];
    for (const m of src.matchAll(RN_IMPORT)) {
      if (/(^|[\s,])ScrollView(\s+as\s+\w+)?\s*(,|$)/.test(m[2])) problems.push(`${rel}: imports ScrollView from react-native`);
    }
    // The app's ScrollView is src/components/ScrollView.tsx, imported by a relative path from any depth (a part of a
    // screen in src/screens/<name>/ writes '../../components/ScrollView').
    const ownImport = [...src.matchAll(/import \{ ScrollView \} from '(\.\.?\/[^']*)';/g)].some((m) => posix.join(posix.dirname(rel), m[1]) === 'src/components/ScrollView');
    if (src.includes('<ScrollView') && !ownImport) problems.push(`${rel}: renders <ScrollView without importing the app's ScrollView`);
    const pieceImport = /import \{ Screen \} from '(\.\/|(\.\.\/)+ui\/)Screen';/.test(src);
    if (scrollOpens(src).some((o) => o.name === 'Screen') && !pieceImport) problems.push(`${rel}: renders <Screen without importing the shared Screen piece`);
    return problems;
  });
  const sources = appSources.map((rel) => [rel, readSrc(rel)]);
  const users = sources.filter(([, src]) => scrollOpens(src).length > 0);
  const direct = directScrollViews(sources);
  check('every screen and component renders the app\'s ScrollView, none React Native\'s directly (the sweep reads at least 40 such files)',
    users.length >= 40 && direct.length === 0, JSON.stringify({ files: users.length, direct }));
  const SEND_SRC = readSrc('src/screens/SendScreen.tsx');
  const PRICE_SRC = readSrc('src/screens/PriceAlertsScreen.tsx');
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: mutant (Send back on React Native\'s ScrollView, multi-line import) is caught',
    directScrollViews([['src/screens/SendScreen.tsx', SEND_SRC.replace("  Platform,\n", "  Platform,\n  ScrollView as Screen,\n").replace("import { Screen } from '../ui/Screen';\n", '')]]).length === 2);
  check('mutant (Price alerts importing it under another name) is caught',
    directScrollViews([['src/screens/PriceAlertsScreen.tsx', PRICE_SRC.replace("RefreshControl, StyleSheet", "RefreshControl, ScrollView as RNScroll, StyleSheet")]]).length === 1);
  check('mutant (a new screen with a scroll view and no import of the app\'s one) is caught',
    directScrollViews([['src/screens/NewScreen.tsx', "import { Text } from 'react-native';\nexport const X = () => <ScrollView><Text>hi</Text></ScrollView>;\n"]]).length === 1);
  const SUB_SCREEN = "import { ScrollView } from '../../components/ScrollView';\nexport const X = () => <ScrollView />;\n";
  check('a part of a screen in a folder of its own (src/screens/settings/) importing the app\'s ScrollView by ../../components/ScrollView is accepted (synthetic)',
    directScrollViews([['src/screens/settings/SubScreen.tsx', SUB_SCREEN]]).length === 0);
  check('mutant (a scroll view imported from a file of that name in the screen\'s own folder, not the app\'s) is caught',
    directScrollViews([['src/screens/settings/SubScreen.tsx', SUB_SCREEN.replace("'../../components/ScrollView'", "'./ScrollView'")]]).length === 1 &&
      directScrollViews([['src/screens/SubScreen.tsx', SUB_SCREEN.replace("'../../components/ScrollView'", "'./ScrollView'")]]).length === 1);
  const TOKENS_SRC = readSrc('src/screens/TokensScreen.tsx');
  check('mutant (Tokens drawing a Screen of its own instead of the shared piece) is caught',
    directScrollViews([['src/screens/TokensScreen.tsx', TOKENS_SRC.replace("import { Screen } from '../ui/Screen';\n", "import { ScrollView as Screen } from 'react-native';\n")]]).length === 2);
  const PIECE_SRC = readSrc('src/ui/Screen.tsx');
  check('mutant (the shared Screen piece drawing React Native\'s ScrollView) is caught',
    directScrollViews([['src/ui/Screen.tsx', PIECE_SRC.replace("import { ScrollView } from '../components/ScrollView';", "import { ScrollView } from 'react-native';")]]).length === 2);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
