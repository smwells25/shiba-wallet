// Localisation groundwork (phase 22 item 6, feature 91), entirely OFFLINE:
// the string tables (app/src/i18n/en.ts, the source of truth, and es.ts, the
// Spanish first draft), the one accessor (app/src/i18n/index.ts: t, tx,
// localize), the device-wide language choice through the storage seam
// (i18n/language-store.ts, i18n/app-language.ts), the locale-aware Activity
// times (i18n/format.ts), the readiness switchboard's text (i18n/
// readiness-text.ts) and the TESTNET banner (i18n/banner.ts).
//
// What it proves:
//  - every migrated id is in both tables, no id is unused, the placeholders
//    of the two languages match, and a missing Spanish entry falls back to
//    English (never to the id);
//  - every entry is either one recorded as migrated (named by id in
//    scripts/fixtures/i18n-english-before.json) or belongs to a named group of
//    later entries; the English recorded in that file is no longer compared;
//  - the golden files (scripts/fixtures/i18n-*-golden.json): every recorded
//    call of a function that builds a sentence gives exactly the recorded
//    English (which entry in which branch, which value in which placeholder),
//    and the Spanish sweep's calls also come out in Spanish with their values
//    kept;
//  - the entries the wallet modules also export equal those constants, and
//    the new text functions give the same English as the module functions
//    they stand beside (readiness rows for every phrase state, inbox, PIN
//    messages, the Activity times, the banner, the spoken links);
//  - the English table equals its snapshots (every id with its exact text,
//    sorted by id): scripts/fixtures/i18n-english-snapshot.json for every id
//    except a removable module's, which are in a snapshot file inside the
//    module; a deliberate rewording is recorded by running
//    `node scripts/check-i18n.mjs --update-english-snapshot`, which rewrites
//    the snapshots and re-records the golden calls whose English changed, and
//    committing that diff with it;
//  - the exact-amount strings are byte-identical in English and in Spanish
//    (no amount goes through the tables or Intl);
//  - source scans: every tx('…') literal and every <T>…</T> text is a table
//    entry, every <T> sits inside a <Text>, only the accessor reads the
//    tables;
//  - the stored language choice (strict parse, device scope, the same key
//    for a second wallet profile) and the controller (save first, then apply);
//  - mutants (rewritten copies of the i18n modules, and broken tables), each
//    shown caught.
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-i18n.mjs
//
// and, only to record a deliberate change of the English table (writes the
// snapshot files and the golden files that changed, prints per file the ids
// added, removed and changed and each re-recorded call with its old and new
// English, and runs no checks):
//
//   node scripts/check-i18n.mjs --update-english-snapshot

import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

import * as I from '../src/i18n/index.ts';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';
import * as LS from '../src/i18n/language-store.ts';
import { createLanguageController } from '../src/i18n/app-language.ts';
import { decimalSeparatorsFor, localTimestampLabel } from '../src/i18n/format.ts';
import * as RT from '../src/i18n/readiness-text.ts';
import { testnetBannerText } from '../src/i18n/banner.ts';
import * as R from '../src/config/readiness.ts';
import { EVM_PROFILES, EVM_TEST_PROFILES } from '../src/config/evm-chain.ts';
import { STORE_KEYS, profileBoundStore, storeKeyScope } from '../src/wallet/store-keys.ts';
import { timestampLabel, directionLabel } from '../src/wallet/history.ts';
import * as inbox from '../src/wallet/inbox.ts';
import * as notif from '../src/wallet/notifications.ts';
import * as duress from '../src/wallet/duress.ts';
import * as lock from '../src/wallet/lock.ts';
import * as pin from '../src/wallet/pin.ts';
import * as sp from '../src/wallet/screen-protection.ts';
import * as ids from '../src/wallet/account-ids.ts';
import * as wo from '../src/wallet/watch-only.ts';
import * as aa from '../src/wallet/aa.ts';
import { REBASING_TOKEN_NOTE } from '../src/wallet/tokens.ts';
import { COLD_SIGN_HOME_LINK } from '../src/wallet/cold-signing.ts';
import * as as from '../src/wallet/activity-sentences.ts';
import * as rbk from '../src/wallet/records-backup.ts';
import * as sessionsMod from '../src/wallet/sessions.ts';
import * as subsMod from '../src/wallet/subscriptions.ts';
import * as recMod from '../src/wallet/recurring.ts';
import * as dcaMod from '../src/wallet/dca.ts';
import * as coldAa from '../src/wallet/cold-aa.ts';
import * as bcast from '../src/wallet/broadcast-outcome.ts';
import { sendRecipientPlaceholder } from '../src/wallet/ens-names.ts';
import { AUTO_LOCK_CHOICES } from '../src/config/prefs.ts';
import { formatBalanceDisplay } from '../src/wallet/balances.ts';
import { activityRowSpokenLead, sendLinkHint, spokenLinkText } from '../src/a11y.ts';
// Phase 23 item 8 (the second pass): the modules whose sentences Settings,
// Send and Staking now show through the string table.
import * as cnets from '../src/wallet/custom-networks.ts';
import * as passkeys from '../src/wallet/passkeys.ts';
import * as ppc from '../src/wallet/phrase-protection-copy.ts';
import * as wcm from '../src/wallet/walletconnect.ts';
import * as pinm from '../src/wallet/pin.ts';
import * as ikeys from '../src/wallet/imported-keys.ts';
// Phase 23 item 8 (the third pass): Bridge, Multisig and the rest of Home.
import * as BR from '../src/wallet/bridge.ts';
import * as MS from '../src/wallet/multisig.ts';
import { delegationLabelSuffix } from '../src/wallet/delegation.ts';
import { tokenSendFeeSentence } from '../src/wallet/token-gas.ts';
// Phase 23 item 8 (the fifth pass): the Settings endpoint tag and its fallback note.
import * as EP from '../src/config/endpoint-probe.ts';
// Phase 23 item 8 (the fourth pass): the wallet modules whose own sentences now go through the table.
import * as TGM from '../src/wallet/token-gas.ts';
import * as STK from '../src/wallet/staking.ts';
import * as PCOST from '../src/wallet/pin-cost.ts';
import * as PNS from '../src/wallet/pin-native-scrypt.ts';
import * as EVMC from '../src/config/evm-chain.ts';
import { PHRASE_UNREADABLE_MESSAGE } from '../src/wallet/storage.ts';
// Phase 28 item 5 (the Spanish gaps of passes p27-emu1 and p27-emu2) and the p28-emu1 fixes.
import * as SPP from '../src/wallet/spending-policy.ts';
import * as SPLT from '../src/wallet/spl-tokens.ts';
import * as SIMM from '../src/wallet/simulation.ts';
import * as RISKM from '../src/wallet/risk.ts';
import * as ENSN from '../src/wallet/ens-names.ts';
import * as PTX from '../src/wallet/period-text.ts';
import * as BRM from '../src/wallet/bridge.ts';
// Pass p28-emu2: the account switcher's spoken label (wallet/accounts.ts) and the stand-in sentence (wallet/aa.ts).
import * as ACC from '../src/wallet/accounts.ts';
// Phase 29 item 5, slice p29-M: the wallet modules whose screen-only sentences now go through the table.
import * as M_REC from '../src/wallet/recovery.ts';
import * as M_INH from '../src/wallet/inheritance.ts';
import * as M_APR from '../src/wallet/approvals.ts';
import * as M_PA from '../src/wallet/price-alerts.ts';
import * as M_PRICES from '../src/wallet/prices.ts';
import * as M_PROOF from '../src/wallet/proof.ts';
import * as M_PK from '../src/wallet/passkeys.ts';
import * as M_CS from '../src/wallet/cold-signing.ts';
import * as M_CA from '../src/wallet/cold-aa.ts';
// Phase 29 item 5, slice p29-N: the modules whose screen-only sentences, constant maps and header titles now go
// through the table.
import * as P29N_DEL from '../src/wallet/delegation.ts';
import * as P29N_WC from '../src/wallet/walletconnect.ts';
// Phase 29 item 5, slice p29-P: the modules whose screen-only lines now go through the table (the others it touched
// are imported above: watch-only, price-alerts, prices, cold-signing, staking, subscriptions, dca, custom-networks,
// walletconnect and bridge), and the engine whose trust statements the Bridge screens show.
import * as P29P_PF from '../src/wallet/portfolio.ts';
import * as P29P_TOK from '../src/wallet/tokens.ts';
import * as P29P_BS from '../src/wallet/browser-sites.ts';
import * as P29P_ENGINE from '@shiba-wallet/chains-evm';
// Phase 29, slice p29-Q (the leftovers of the Spanish device pass p29-emu3): the Contacts scanner sentence (i18n/
// article.ts), the Risk overview's source lines (wallet/insights.ts), the NFT tile's spoken label (wallet/nfts.ts); the
// switcher's spoken multisig row is in wallet/multisig.ts, imported above as MS.
import * as P29Q_AR from '../src/i18n/article.ts';
import * as P29Q_INS from '../src/wallet/insights.ts';
import * as P29Q_NFT from '../src/wallet/nfts.ts';
import { checkFailuresOnStdout as check, failed, memoryStore, passed, valueReexportSpecifiers } from './harness.mjs';
import { appSource } from './source-query.mjs';
import { wcSheetText } from './wc-sheet-source.mjs';

// The English of a string-table entry (src/i18n/en.ts read by structure), with its placeholders filled:
// the sentences of wallet/broadcast-outcome.ts live only in the table.
const catalogEnglish = (key, params) => appSource.catalogText(key, 'en', params);
import { partsText, readScreen, screenParts } from './screen-parts.mjs';

// Some calls below format dates through config/dates.ts localDateLabel, which
// labels a timestamp in the LOCAL calendar by design, so their text depends on
// the machine's time zone (timestamp 0 is 1969-12-31 in America/New_York and
// 1970-01-01 in UTC, where CI runs), and the golden files were recorded under
// TZ=UTC. The check therefore pins UTC before any date is formatted. Node
// re-reads the zone when process.env.TZ is assigned, and nothing imported
// above formats a date at import time; the zone check in the fourth pass
// proves both.
process.env.TZ = 'UTC';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
const SRC = join(APP, 'src');
const read = (rel) => readFileSync(join(APP, rel), 'utf8');
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g;
const placeholders = (s) => [...new Set([...s.matchAll(PLACEHOLDER)].map((m) => m[1]))].sort();
const isTemplate = (s) => placeholders(s).length > 0;
const EN_IDS = Object.keys(en);

// The English snapshot: every id of the English table with its exact text, sorted by id, so that moving a line inside
// en.ts changes nothing and rewording one changes exactly one entry of a snapshot. The snapshots are the one byte pin
// of the whole English table. A deliberate rewording is made by changing en.ts, running the update command below,
// and committing the snapshots' diff with the change, so that a reviewer sees which sentences changed. Without the
// flag this script never writes a snapshot.
//
// The entries are split over several files. The general snapshot (scripts/fixtures/i18n-english-snapshot.json) holds
// every id except those of removable modules (scripts/ci/check-removable-modules.mjs): what belongs to such a module
// may live only in the module's own places or between its markers, so each module registers, between its markers
// below, its ids and a snapshot file inside one of its places. Every id of the table is in exactly one file: its
// module's if a module registered it, the general one otherwise. With no module registered, the general snapshot
// holds the whole table.
//
// Each file is a JSON array of objects, each exactly { "id": "<id>", "en": "<text>" }, and it must stay that way; do
// not "simplify" it into one object keyed by id. The pre-commit secret scan looks for twelve or more BIP-39 wordlist
// words in a row across the whole file, not line by line, and punctuation and line breaks do not end such a run. In
// an object sorted by id, the end of one sentence, the next id's words and the next sentence chain into one long run
// that the entries never form in en.ts, and a window of it can pass the BIP-39 checksum by chance (it did, at the
// first attempt). The keys "id" and "en" are not wordlist words, so in this form every run is cut between an id and
// its text and between one entry and the next: a run can only lie inside one id or inside one sentence, which en.ts
// already holds.
const SNAPSHOT_REL = 'scripts/fixtures/i18n-english-snapshot.json';
const SNAPSHOT_UPDATE_FLAG = '--update-english-snapshot';
const SNAPSHOT_UPDATE_COMMAND = `node scripts/check-i18n.mjs ${SNAPSHOT_UPDATE_FLAG}`;
// The snapshot of a table, held in memory as an id → text map: its entries sorted by id (code-unit order, so the
// result is the same on every machine).
const englishSnapshotOf = (table) => Object.fromEntries(Object.keys(table).sort().map((id) => [id, table[id]]));
// The snapshot's file text: an array of { id, en } in id order, two-space indent and a final newline.
const snapshotText = (snapshot) =>
  `${JSON.stringify(Object.keys(snapshot).sort().map((id) => ({ id, en: snapshot[id] })), null, 2)}\n`;
// Reads a snapshot file's text into an id → text map, and says what is wrong with its form ('' when nothing is):
// it must be an array of objects whose keys are exactly "id" then "en", both strings, with no id twice, written
// exactly as snapshotText writes it (so in id order, two-space indent, a final newline).
function readSnapshotText(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { snapshot: {}, problem: `not JSON (${e.message})` };
  }
  if (!Array.isArray(parsed)) return { snapshot: {}, problem: 'not an array of { "id", "en" } objects' };
  const bad = parsed.findIndex((x) => x === null || typeof x !== 'object' || Array.isArray(x) ||
    Object.keys(x).join() !== 'id,en' || typeof x.id !== 'string' || typeof x.en !== 'string');
  if (bad >= 0) return { snapshot: {}, problem: `element ${bad} is not exactly { "id": string, "en": string }` };
  const snapshot = {};
  const twice = [];
  for (const { id, en: text1 } of parsed) {
    if (Object.hasOwn(snapshot, id)) twice.push(id);
    snapshot[id] = text1;
  }
  if (twice.length > 0) return { snapshot, problem: `ids listed twice: ${twice.join(', ')}` };
  if (text !== snapshotText(snapshot)) return { snapshot, problem: 'not in id order, or not written with a two-space indent and a final newline' };
  return { snapshot, problem: '' };
}
// What differs between one snapshot and the entries meant for it: ids the entries have and the snapshot lacks, ids
// the snapshot has and the entries lack, and ids whose text differs (with both texts). The update command prints it.
function snapshotDiff(snapshot, table) {
  const added = Object.keys(table).filter((id) => !Object.hasOwn(snapshot, id)).sort();
  const removed = Object.keys(snapshot).filter((id) => !Object.hasOwn(table, id)).sort();
  const changed = Object.keys(table).filter((id) => Object.hasOwn(snapshot, id) && snapshot[id] !== table[id]).sort()
    .map((id) => ({ id, snapshot: snapshot[id], table: table[id] }));
  return { added, removed, changed };
}
const snapshotDiffLines = (d) => [
  ...d.changed.map((c) => `text changed: ${c.id}: snapshot ${JSON.stringify(c.snapshot)}, table ${JSON.stringify(c.table)}`),
  ...d.added.map((id) => `added: ${id}`),
  ...d.removed.map((id) => `removed: ${id}`),
];
// The snapshot files and the ids each must hold: one entry per removable module (its file and its ids), then the
// general file for every other id. `modules` is a list of { file, ids }.
function snapshotPlan(table, modules) {
  const owner = new Map();
  for (const m of modules) for (const id of m.ids) if (!owner.has(id)) owner.set(id, m.file);
  const files = [...modules.map((m) => m.file), SNAPSHOT_REL];
  const expected = Object.fromEntries(files.map((f) => [f, {}]));
  for (const id of Object.keys(table)) expected[owner.get(id) ?? SNAPSHOT_REL][id] = table[id];
  return { files, owner, expected: Object.fromEntries(files.map((f) => [f, englishSnapshotOf(expected[f])])) };
}
// Compares the table with the snapshot files as read (`read` maps each file to its id → text map, or to null when
// the file is missing). Every id of the table must be in exactly one file, the one the plan gives it, with its exact
// text; every id of a file must be in the table. One line per difference, naming the id and the file.
function snapshotUnionLines(table, modules, read) {
  const { files, owner } = snapshotPlan(table, modules);
  const lines = [];
  for (const f of files) if (read[f] === null || read[f] === undefined) lines.push(`snapshot file missing: ${f}`);
  const holders = new Map();
  for (const f of files) for (const id of Object.keys(read[f] ?? {})) holders.set(id, [...(holders.get(id) ?? []), f]);
  for (const id of Object.keys(table).sort()) {
    const home = owner.get(id) ?? SNAPSHOT_REL;
    const inFiles = holders.get(id) ?? [];
    if (inFiles.length === 0) lines.push(`id added to the table and not in the snapshot: ${id} (it belongs in ${home})`);
    else if (inFiles.length > 1) lines.push(`id in more than one snapshot: ${id} (in ${inFiles.join(' and ')}; it belongs in ${home})`);
    else if (inFiles[0] !== home) lines.push(`id in the wrong snapshot: ${id} (in ${inFiles[0]}; it belongs in ${home})`);
    else if (read[home][id] !== table[id]) lines.push(`text changed: ${id} (${home}): snapshot ${JSON.stringify(read[home][id])}, table ${JSON.stringify(table[id])}`);
  }
  for (const [id, inFiles] of [...holders].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!Object.hasOwn(table, id)) lines.push(`id in the snapshot and gone from the table: ${id} (in ${inFiles.join(' and ')})`);
  }
  return lines;
}

// The golden files: calls of the functions that build sentences (the function, its arguments and the English it
// returned when the call was recorded). The checks of each pass below replay every call in English and require the
// recorded English, so they show how a sentence is composed (which entry in which branch, which value in which
// placeholder), which the snapshots of the table do not; the Spanish sweep also replays them with Spanish active.
// A deliberate rewording re-records them with the same update command as the snapshots: each call is replayed and,
// where its English now differs, only that case's "out" is rewritten, in the file's own formatting.
const GOLDEN_FILES = [
  'scripts/fixtures/i18n-fourth-pass-golden.json', 'scripts/fixtures/i18n-fifth-pass-golden.json',
  'scripts/fixtures/i18n-sixth-pass-golden.json', 'scripts/fixtures/i18n-seventh-pass-golden.json',
  'scripts/fixtures/i18n-p29m-golden.json', 'scripts/fixtures/i18n-p29n-golden.json',
  'scripts/fixtures/i18n-p29p-golden.json', 'scripts/fixtures/i18n-p29q-golden.json',
];
const GOLDEN_FNS = {
  wei: (x) => `${x} wei`,
  payee: (a) => (a.startsWith('0x69') ? 'Payee' : null),
  // Slice p29-M: the labels a guardian or heir set is shown with (a label the user typed, or none).
  labelAlice: (a) => (a.toLowerCase().startsWith('0x1111') ? 'Alice' : null),
  labelAll: (a) => ({ '0x11': 'Alice', '0x22': 'Bob', '0x33': 'Carol' })[a.toLowerCase().slice(0, 4)] ?? null,
};
function goldenArg(v) {
  if (Array.isArray(v)) return v.map(goldenArg);
  if (v && typeof v === 'object') {
    if (typeof v.$b === 'string') return BigInt(v.$b);
    if (v.$u === 1) return undefined;
    if (typeof v.$f === 'string') return GOLDEN_FNS[v.$f];
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, goldenArg(x)]));
  }
  return v;
}
const goldenSer = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? `${x}n` : x));
/** The golden cases whose migrated function no longer gives the recorded English. */
async function goldenProblems(cases, modules) {
  const bad = [];
  for (const c of cases) {
    const fn = modules[c.module]?.[c.fn];
    if (typeof fn !== 'function') { bad.push(`${c.module} ${c.fn}: no such function`); continue; }
    const out = fn(...goldenArg(c.args));
    if (goldenSer(out) !== goldenSer(c.out)) bad.push(`${c.module} ${c.fn}: ${goldenSer(out).slice(0, 120)} ≠ ${goldenSer(c.out).slice(0, 120)}`);
  }
  return bad;
}
/** The modules a golden file's cases name (paths under src/), imported by path: the same instances the checks use. */
async function goldenModulesFor(cases) {
  const names = [...new Set(cases.map((c) => c.module))];
  return Object.fromEntries(await Promise.all(names.map(async (m) => [m, await import(`../src/${m}`)])));
}
// A JSON reader that also says where each value lies in the text (start and end offsets), so that the update can
// replace one case's "out" and leave every other byte of the file as it was.
function jsonWithSpans(text) {
  let i = 0;
  const ATOM = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
  const fail = (what) => { throw new Error(`${what} at offset ${i}`); };
  const ws = () => { while (i < text.length && ' \t\n\r'.includes(text[i])) i += 1; };
  const expect = (ch) => { if (text[i] !== ch) fail(`expected ${ch}`); i += 1; };
  const string = () => {
    const s = i;
    expect('"');
    while (text[i] !== '"') { if (i >= text.length) fail('unterminated string'); i += text[i] === '\\' ? 2 : 1; }
    i += 1;
    return JSON.parse(text.slice(s, i));
  };
  const value = () => {
    ws();
    const start = i;
    let node;
    if (text[i] === '{') {
      i += 1;
      const entries = [];
      ws();
      if (text[i] === '}') i += 1;
      else for (;;) { ws(); const k = string(); ws(); expect(':'); entries.push([k, value()]); ws(); if (text[i] === ',') { i += 1; continue; } expect('}'); break; }
      node = { kind: 'object', entries };
    } else if (text[i] === '[') {
      i += 1;
      const items = [];
      ws();
      if (text[i] === ']') i += 1;
      else for (;;) { items.push(value()); ws(); if (text[i] === ',') { i += 1; continue; } expect(']'); break; }
      node = { kind: 'array', items };
    } else if (text[i] === '"') {
      string();
      node = { kind: 'string' };
    } else {
      ATOM.lastIndex = i;
      const m = ATOM.exec(text);
      if (!m) fail('unexpected character');
      i += m[0].length;
      node = { kind: 'atom' };
    }
    node.start = start;
    node.end = i;
    return node;
  };
  const root = value();
  ws();
  if (i !== text.length) fail('trailing text');
  return root;
}
// The ways a value may be written in a golden file: compact, or indented by 1, 2 or 4 spaces with its inner lines
// carrying the indentation of the line it starts on. The update uses, for each case, the way that reproduces the
// case's present "out" exactly.
function goldenWriters(text, start) {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const indent = /^[ \t]*/.exec(text.slice(lineStart, start))[0];
  return [(v) => JSON.stringify(v), ...[1, 2, 4].map((n) => (v) => JSON.stringify(v, null, n).split('\n').join(`\n${indent}`))];
}
/**
 * What the update command would do to one golden file: every case replayed in English (with `modules`, or the
 * modules its cases name), the cases whose English differs listed with the old and the new output, and the file's
 * new text, in which only those cases' "out" values differ. A case whose function is gone or throws, or whose "out"
 * cannot be written back in the file's own form, is an error, and then the file must not be written.
 */
async function goldenUpdatePlan(rel, text, modules = null) {
  const errors = [];
  let data;
  let root;
  try {
    data = JSON.parse(text);
    root = jsonWithSpans(text);
  } catch (e) {
    return { changes: [], errors: [`${rel}: not JSON (${e.message})`], newText: text, unwritable: [] };
  }
  const casesNode = root.entries.find(([k]) => k === 'cases')?.[1];
  if (!Array.isArray(data.cases) || casesNode?.kind !== 'array') return { changes: [], errors: [`${rel}: no "cases" array`], newText: text, unwritable: [] };
  const mods = modules ?? await goldenModulesFor(data.cases);
  const changes = [];
  const unwritable = [];
  data.cases.forEach((c, k) => {
    const span = casesNode.items[k].entries?.find(([key]) => key === 'out')?.[1];
    const writer = span && goldenWriters(text, span.start).find((w) => w(c.out) === text.slice(span.start, span.end));
    if (!writer) unwritable.push(k);
    const fn = mods[c.module]?.[c.fn];
    if (typeof fn !== 'function') { errors.push(`${rel} case ${k}: ${c.module} ${c.fn} is no longer a function`); return; }
    let out;
    try {
      out = fn(...goldenArg(c.args));
    } catch (e) {
      errors.push(`${rel} case ${k}: ${c.module} ${c.fn}(${goldenSer(c.args)}) throws: ${e.message}`);
      return;
    }
    const ser = goldenSer(out);
    if (ser === goldenSer(c.out)) return;
    if (ser === undefined) { errors.push(`${rel} case ${k}: ${c.module} ${c.fn} returns nothing that can be recorded`); return; }
    if (!writer) { errors.push(`${rel} case ${k}: its "out" is not written in a form the update can reproduce byte for byte`); return; }
    const next = JSON.parse(ser);
    changes.push({ k, module: c.module, fn: c.fn, args: c.args, old: c.out, next, start: span.start, end: span.end, text: writer(next) });
  });
  let newText = text;
  for (const ch of [...changes].sort((a, b) => b.start - a.start)) newText = newText.slice(0, ch.start) + ch.text + newText.slice(ch.end);
  if (changes.length > 0) {
    const expected = JSON.parse(text);
    for (const ch of changes) expected.cases[ch.k].out = ch.next;
    if (goldenSer(JSON.parse(newText)) !== goldenSer(expected)) errors.push(`${rel}: the rewritten text does not read back as the file with only the changed cases replaced`);
  }
  return { changes, errors, newText, unwritable };
}
const goldenChangeLines = (rel, plan) => plan.changes.map((ch) =>
  `${rel} case ${ch.k}: ${ch.module} ${ch.fn}(${goldenSer(ch.args)}): was ${goldenSer(ch.old)}, now ${goldenSer(ch.next)}`);

// The entries of removable modules (scripts/ci/check-removable-modules.mjs). A module adds its ids to
// REMOVABLE_MODULE_NEW, and registers its snapshot file with those ids in REMOVABLE_SNAPSHOTS, between its own
// markers below, so that removing the module removes them too.
const REMOVABLE_MODULE_NEW = [];
const REMOVABLE_SNAPSHOTS = [];
// demo:agent-purchase begin
// The personal-agent demonstration (phase 31 step 7): its readiness row. The two notes of its Settings switch went with
// the switch in slice p32-7b.
const AGENT_PURCHASE_DEMO_NEW = ['readiness.agent-purchase-demo.title', 'readiness.agent-purchase-demo.reason'];
// Phase 33, slice p33-26: the purchase card's and the payment line's own sentences and row labels (app/src/demo/
// agent-purchase/approval-card.ts and payment-line.ts), each English text exactly the module's English of commit
// e5451df (check-agent-purchase-app.mjs proves it), each with a Spanish draft.
AGENT_PURCHASE_DEMO_NEW.push(
  'agent-purchase-demo.card.title', 'agent-purchase-demo.card.doesNotPay', 'agent-purchase-demo.card.digestNote',
  'agent-purchase-demo.card.namesUnverified', 'agent-purchase-demo.card.hiddenCharacters', 'agent-purchase-demo.card.untrackedToken',
  'agent-purchase-demo.card.expired', 'agent-purchase-demo.card.farExpiry', 'agent-purchase-demo.card.otherChain',
  'agent-purchase-demo.row.company', 'agent-purchase-demo.row.shop', 'agent-purchase-demo.row.item', 'agent-purchase-demo.row.quantity',
  'agent-purchase-demo.row.price', 'agent-purchase-demo.row.payee', 'agent-purchase-demo.row.validUntil', 'agent-purchase-demo.row.orderId',
  'agent-purchase-demo.row.revision', 'agent-purchase-demo.row.termsDigest',
  'agent-purchase-demo.line.purchase', 'agent-purchase-demo.line.itemLabel', 'agent-purchase-demo.line.itemLabelShortened',
  'agent-purchase-demo.line.matches', 'agent-purchase-demo.line.several', 'agent-purchase-demo.line.alreadyPaid',
  'agent-purchase-demo.line.differs', 'agent-purchase-demo.line.unexplained', 'agent-purchase-demo.line.otherNetwork',
  'agent-purchase-demo.line.differsTooLong', 'agent-purchase-demo.line.allPaid', 'agent-purchase-demo.line.calls',
  'agent-purchase-demo.line.otherToken', 'agent-purchase-demo.line.coin', 'agent-purchase-demo.line.notTransfer',
  'agent-purchase-demo.line.otherPayee', 'agent-purchase-demo.line.otherAmount', 'agent-purchase-demo.line.expired',
  'agent-purchase-demo.line.otherSender',
);
REMOVABLE_MODULE_NEW.push(...AGENT_PURCHASE_DEMO_NEW);
// The demonstration's English snapshot lives in its own folder (see the English snapshot above).
REMOVABLE_SNAPSHOTS.push({ file: 'src/demo/agent-purchase/i18n-english-snapshot.json', ids: AGENT_PURCHASE_DEMO_NEW });
// demo:agent-purchase end

if (process.argv.includes(SNAPSHOT_UPDATE_FLAG)) {
  // Update mode: rewrite every snapshot file from the table and re-record every golden call whose English changed;
  // say per file what changed, write no file in which nothing changed, and run no checks. A golden file with an
  // error (a function gone or throwing, a case that cannot be written back in the file's own form) is not written,
  // and the command then ends with a non-zero exit code.
  const { files, expected } = snapshotPlan(en, REMOVABLE_SNAPSHOTS);
  for (const f of files) {
    let present = null;
    try {
      present = read(f);
    } catch {
      present = null;
    }
    const previous = present === null ? {} : readSnapshotText(present).snapshot;
    const next = snapshotText(expected[f]);
    const d = snapshotDiff(previous, expected[f]);
    if (present === next) {
      console.log(`check-i18n: ${f} (${Object.keys(expected[f]).length} English entries) is the table already; not written`);
      continue;
    }
    writeFileSync(join(APP, f), next);
    console.log(`check-i18n: wrote ${f} (${Object.keys(expected[f]).length} English entries): added ${d.added.length}, removed ${d.removed.length}, changed ${d.changed.length}`);
    for (const line of snapshotDiffLines(d)) console.log(`  ${line}`);
  }
  let goldenErrors = 0;
  for (const f of GOLDEN_FILES) {
    const plan = await goldenUpdatePlan(f, read(f));
    if (plan.errors.length > 0) {
      goldenErrors += plan.errors.length;
      console.log(`check-i18n: NOT written ${f}: ${plan.errors.length} error(s)`);
      for (const line of plan.errors) console.log(`  ${line}`);
      continue;
    }
    if (plan.changes.length === 0) {
      console.log(`check-i18n: ${f}: every recorded call gives the recorded English; not written`);
      continue;
    }
    writeFileSync(join(APP, f), plan.newText);
    console.log(`check-i18n: wrote ${f}: ${plan.changes.length} case(s) re-recorded`);
    for (const line of goldenChangeLines(f, plan)) console.log(`  ${line}`);
  }
  console.log('check-i18n: no checks were run');
  process.exit(goldenErrors > 0 ? 1 : 0);
}

// ---------------------------------------------------------------------------
console.log('check-i18n: the English snapshots (every English entry, byte for byte)');
// ---------------------------------------------------------------------------
let SNAPSHOT_MUTANTS = 0;
let SNAPSHOT_CAUGHT = 0;
{
  const { files } = snapshotPlan(en, REMOVABLE_SNAPSHOTS);
  const readFiles = {};
  const problems = [];
  for (const f of files) {
    let text = null;
    try {
      text = read(f);
    } catch {
      text = null;
    }
    if (text === null) {
      readFiles[f] = null;
      problems.push(`${f}: missing`);
      continue;
    }
    const r = readSnapshotText(text);
    readFiles[f] = r.snapshot;
    if (r.problem) problems.push(`${f}: ${r.problem}`);
  }
  const lines = snapshotUnionLines(en, REMOVABLE_SNAPSHOTS, readFiles);
  const held = files.reduce((n, f) => n + Object.keys(readFiles[f] ?? {}).length, 0);
  check(`the English table equals the snapshots exactly (${held} entries in ${files.length} file(s): ${files.join(', ')}), each id in exactly one file`,
    lines.length === 0,
    `${lines.join('; ')}. If the change is deliberate, run \`${SNAPSHOT_UPDATE_COMMAND}\` in app/ and commit the snapshots' diff with it`);
  check('…and every snapshot file is in its stable form (an array of { "id", "en" } in id order, no id twice, two-space indent, a final newline)',
    problems.length === 0, `${problems.join('; ')}; rewrite them with \`${SNAPSHOT_UPDATE_COMMAND}\` in app/`);
  // Moving entries inside en.ts changes the table's key order only: the snapshots of the reversed table are the same.
  const reversed = Object.fromEntries(Object.entries(en).reverse());
  const planNow = snapshotPlan(en, REMOVABLE_SNAPSHOTS);
  const planReversed = snapshotPlan(reversed, REMOVABLE_SNAPSHOTS);
  check('…moving entries inside the table changes nothing (the snapshots of the table in reverse order are the same text)',
    planNow.files.every((f) => snapshotText(planReversed.expected[f]) === snapshotText(planNow.expected[f])));

  const caughtS = (name, wasCaught) => {
    SNAPSHOT_MUTANTS += 1;
    if (wasCaught) SNAPSHOT_CAUGHT += 1;
    check(`mutant caught (English snapshot): ${name}`, wasCaught);
  };
  // The mutants compare a broken table, or broken snapshots, with the snapshots of the table as it is now (not with
  // the files), so that a real difference between the table and the files fails only the checks above, never a
  // mutant. The module mutants use the first registered module; with none registered they use a module made up here
  // of one general id, so that they still run.
  const freeIds = EN_IDS.filter((id) => !isTemplate(en[id]) && en[id].length > 1 && !planNow.owner.has(id));
  const [someId, otherId] = freeIds;
  const modules = REMOVABLE_SNAPSHOTS.length > 0 ? REMOVABLE_SNAPSHOTS : [{ file: 'scripts/fixtures/a-module-snapshot.json', ids: [freeIds[2]] }];
  const plan = snapshotPlan(en, modules);
  const moduleFile = modules[0].file;
  const moduleId = modules[0].ids.find((id) => Object.hasOwn(en, id));
  const good = () => Object.fromEntries(plan.files.map((f) => [f, { ...plan.expected[f] }]));
  const linesFor = (table, files) => snapshotUnionLines(table, modules, files);
  const only = (ls, prefix, id) => ls.length === 1 && ls[0].startsWith(`${prefix}: ${id}`);
  check('…the snapshots of the table as it is now show no difference (the baseline of the mutants below)', linesFor(en, good()).length === 0);
  const oneChar = { ...en, [someId]: en[someId].slice(0, -1) + (en[someId].endsWith('!') ? '?' : '!') };
  const lOne = linesFor(oneChar, good());
  caughtS('one character of one English entry changed (named, with both texts)',
    only(lOne, 'text changed', someId) && lOne[0].includes(JSON.stringify(en[someId])) && lOne[0].includes(JSON.stringify(oneChar[someId])));
  caughtS('an entry added to the table only',
    only(linesFor({ ...en, 'home.footer.notInSnapshot': 'A sentence the snapshot lacks.' }, good()), 'id added to the table and not in the snapshot', 'home.footer.notInSnapshot'));
  const withoutSome = good();
  delete withoutSome[SNAPSHOT_REL][someId];
  caughtS('an id present in the table and missing from the snapshot', only(linesFor(en, withoutSome), 'id added to the table and not in the snapshot', someId));
  const { [someId]: droppedFromTable, ...tableWithout } = en;
  caughtS('an id present in the snapshot and gone from the table',
    typeof droppedFromTable === 'string' && only(linesFor(tableWithout, good()), 'id in the snapshot and gone from the table', someId));
  const lSwap = linesFor({ ...en, [someId]: en[otherId], [otherId]: en[someId] }, good());
  caughtS('two entries\' texts swapped (both named)',
    lSwap.length === 2 && [someId, otherId].every((id) => lSwap.some((l) => l.startsWith(`text changed: ${id} `))));
  const moduleInGeneral = good();
  moduleInGeneral[SNAPSHOT_REL][moduleId] = moduleInGeneral[moduleFile][moduleId];
  delete moduleInGeneral[moduleFile][moduleId];
  caughtS('a module\'s id moved into the general snapshot', only(linesFor(en, moduleInGeneral), 'id in the wrong snapshot', moduleId));
  const generalInModule = good();
  generalInModule[moduleFile][someId] = generalInModule[SNAPSHOT_REL][someId];
  delete generalInModule[SNAPSHOT_REL][someId];
  caughtS('a general id moved into a module\'s snapshot', only(linesFor(en, generalInModule), 'id in the wrong snapshot', someId));
  const inBoth = good();
  inBoth[moduleFile][someId] = inBoth[SNAPSHOT_REL][someId];
  caughtS('an id in two snapshots', only(linesFor(en, inBoth), 'id in more than one snapshot', someId));
  const moduleChar = { ...en, [moduleId]: en[moduleId].slice(0, -1) + (en[moduleId].endsWith('!') ? '?' : '!') };
  const lModuleChar = linesFor(moduleChar, good());
  caughtS('one character of a module\'s sentence changed', only(lModuleChar, 'text changed', moduleId) && lModuleChar[0].includes(`(${moduleFile})`));
  const moduleMissing = good();
  moduleMissing[moduleFile] = null;
  const lMissing = linesFor(en, moduleMissing);
  caughtS('a module\'s snapshot file missing',
    lMissing[0] === `snapshot file missing: ${moduleFile}` && modules[0].ids.filter((id) => Object.hasOwn(en, id)).every((id) => lMissing.some((l) => l.startsWith(`id added to the table and not in the snapshot: ${id} `))));
  const goodText = snapshotText(plan.expected[SNAPSHOT_REL]);
  const goodIsGood = readSnapshotText(goodText).problem === '';
  const unsorted = `${JSON.stringify(JSON.parse(goodText).reverse(), null, 2)}\n`;
  caughtS('a snapshot file written out of id order', goodIsGood && readSnapshotText(unsorted).problem !== '');
  const objectForm = `${JSON.stringify(plan.expected[SNAPSHOT_REL], null, 2)}\n`;
  caughtS('a snapshot file in the form of one object keyed by id', goodIsGood && readSnapshotText(objectForm).problem !== '');
  const twiceListed = `${JSON.stringify([...JSON.parse(goodText), JSON.parse(goodText).at(-1)], null, 2)}\n`;
  caughtS('a snapshot file that lists an id twice', goodIsGood && readSnapshotText(twiceListed).problem !== '');
  check(`English snapshot: at least five mutants of its own, all caught (${SNAPSHOT_CAUGHT} of ${SNAPSHOT_MUTANTS})`,
    SNAPSHOT_MUTANTS >= 5 && SNAPSHOT_CAUGHT === SNAPSHOT_MUTANTS);
}

// ---------------------------------------------------------------------------
console.log('check-i18n: the tables');
// ---------------------------------------------------------------------------
{
  const missing = EN_IDS.filter((id) => typeof es[id] !== 'string');
  check(`every one of the ${EN_IDS.length} migrated ids has a Spanish entry`, missing.length === 0, missing.join(', '));
  const extra = Object.keys(es).filter((id) => !(id in en));
  check('…and Spanish has no id English lacks', extra.length === 0, extra.join(', '));
  const mismatch = EN_IDS.filter((id) => typeof es[id] === 'string' && placeholders(en[id]).join() !== placeholders(es[id]).join());
  check('the placeholders of every Spanish entry are exactly the English ones', mismatch.length === 0, mismatch.join(', '));
  const empty = [...EN_IDS.filter((id) => !en[id].trim()), ...Object.keys(es).filter((id) => !es[id].trim())];
  check('no entry is empty', empty.length === 0, empty.join(', '));
  const seen = new Map();
  const dup = [];
  for (const id of EN_IDS) {
    if (isTemplate(en[id])) continue;
    if (seen.has(en[id])) dup.push(`${seen.get(en[id])} = ${id}`);
    seen.set(en[id], id);
  }
  check('every placeholder-free English text is one entry (the English → id map is exact)', dup.length === 0, dup.join('; '));
  // A Spanish text that is itself an English entry must translate to itself,
  // or localize() would translate an already translated string again.
  const unstable = Object.entries(es).filter(([id, v]) => seen.has(v) && seen.get(v) !== id && es[seen.get(v)] !== v).map(([id]) => id);
  check('a Spanish text equal to another English entry translates to itself (localize is a fixed point)', unstable.length === 0, unstable.join(', '));
  const idShape = EN_IDS.filter((id) => !/^[a-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/.test(id));
  check('ids are stable dotted names ("area.what")', idShape.length === 0, idShape.join(', '));
}

// ---------------------------------------------------------------------------
console.log('check-i18n: the accessor');
// ---------------------------------------------------------------------------
{
  check('t() in English returns the table text for every placeholder-free id',
    EN_IDS.filter((id) => !isTemplate(en[id])).every((id) => I.t(id) === en[id]));
  check('t() fills {name} placeholders', I.t('home.token.send', { symbol: 'USDC' }) === 'Send USDC' && I.t('inbox.unread.many', { count: 7 }) === '7 unread entries.');
  check('a placeholder with no value is left as written (visible, never silently empty)', I.t('home.token.send') === 'Send {symbol}' && I.fill('a {x} b', { y: 1 }) === 'a {x} b');
  check('an extra parameter is ignored', I.t('receive.title.coin', { symbol: 'ETH', extra: 'x' }) === 'Receive ETH');
  check('English fallback: an id missing from the Spanish table gives the English text, never the id',
    I.translateFrom({ en, es: {} }, 'es', 'inbox.empty') === en['inbox.empty'] &&
      I.translateFrom({ en, es: {} }, 'es', 'home.token.send', { symbol: 'X' }) === 'Send X');
  check('…and Spanish is used where it exists', I.translateIn('es', 'inbox.empty') === es['inbox.empty'] && I.translateIn('es', 'home.token.send', { symbol: 'X' }) === 'Enviar X');
  check('localize: English is returned unchanged in English', I.localizeIn('en', 'Cancel') === 'Cancel');
  check('localize: an English entry becomes Spanish in Spanish', I.localizeIn('es', 'Cancel') === 'Cancelar' && I.localizeIn('es', en['inbox.empty']) === es['inbox.empty']);
  check('localize: anything else is returned unchanged (an amount, an address, a name the user typed, an unmigrated sentence)',
    ['0.0002 test ETH', '0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F', 'Account 1', 'Savings', 'This is not a table entry.'].every((x) => I.localizeIn('es', x) === x));
  check('localize keeps a link or chip decoration and translates the rest ("Send ↗", "✓ Off", "Upgraded ✓")',
    I.localizeIn('es', 'Send ↗') === 'Enviar ↗' && I.localizeIn('es', '✓ Off') === '✓ Desactivado' && I.localizeIn('es', 'Upgraded ✓') === 'Mejorada ✓' &&
      I.localizeIn('es', 'Nonsense ↗') === 'Nonsense ↗');
  check('the device locale tag picks the language: any Spanish tag → es, anything else → en',
    ['es', 'es_ES', 'es-419', 'ES_mx', ' es-AR '].every((x) => I.languageForLocaleTag(x) === 'es') &&
      ['en_US', 'en', 'fr_FR', 'pt-BR', '', null, undefined, 'e'].every((x) => I.languageForLocaleTag(x) === 'en'));
  check('a choice resolves: system follows the device, en / es are fixed',
    I.resolveLanguage('system', 'es_ES') === 'es' && I.resolveLanguage('system', 'de') === 'en' && I.resolveLanguage('en', 'es_ES') === 'en' && I.resolveLanguage('es', null) === 'es');
  check('setActiveLanguage switches and notifies once; an unknown language is ignored', (() => {
    let n = 0;
    const off = I.subscribeLanguage(() => { n += 1; });
    I.setActiveLanguage('es');
    const a = I.activeLanguage() === 'es' && I.t('common.cancel') === 'Cancelar' && I.tx('Cancel') === 'Cancelar';
    I.setActiveLanguage('es');
    I.setActiveLanguage('fr');
    I.setActiveLanguage('en');
    off();
    I.setActiveLanguage('es');
    I.setActiveLanguage('en');
    return a && n === 2 && I.activeLanguage() === 'en';
  })());
}

// ---------------------------------------------------------------------------
console.log('check-i18n: the entries (migrated or in a named group, Spanish drafts, the constants the wallet modules export)');
// ---------------------------------------------------------------------------
// The record of the migration (scripts/fixtures/i18n-english-before.json) is read for its ids only: which entries
// were migrated, and by which step (its "base" field), so that each step's checks below can name its own entries.
// The English it records is not compared with the tables any more; the "before" texts of its "changed" records are
// used only as the old wording that a mutant puts back.
const FIXTURE = JSON.parse(read('scripts/fixtures/i18n-english-before.json'));
const MIGRATED_IDS = new Set(['literal', 'template', 'composite'].flatMap((s) => Object.keys(FIXTURE[s])));
// Phase 23 item 8 (the third pass): the spoken scan label of a co-signer's address field is new.
const THIRD_PASS_NEW = ['multisig.cosigner.scanLabel'];
// Phase 23 item 8 (the hygiene slice): the wallet's own period words (wallet/period-text.ts) are new.
const PERIOD_NEW = ['period.second', 'period.seconds', 'period.minute', 'period.minutes', 'period.hour', 'period.hours', 'period.day', 'period.days'];
// Pass p23-mint: the mint confirm's call line (two forms) and the one line for a receiving transaction that is this wallet's own mint or delivery.
const BRIDGE_MINT_NEW = ['bridge.record.receivingMintSent', 'bridge.record.receivingDeliverySent', 'bridge.mint.call', 'bridge.mint.callOne'];
// Pass p23-build: the wipe dialog's sentence naming the other records it deletes and what it keeps (finding 1),
// and the navigation bar's last style attempt in Settings → Developer (finding 3).
const BUILD_FIX_NEW = ['settings.wipe.records', 'settings.navBar.notYet', 'settings.navBar.applied', 'settings.navBar.unavailable', 'settings.navBar.failed'];
// Pass p23-navbar: the navigation bar's style set through the app's own module, by the platform API or the compat flag, and Android 7 left unchanged.
const NAVBAR_FIX_NEW = ['settings.navBar.appliedPlatform', 'settings.navBar.appliedCompat', 'settings.navBar.unsupported'];
// Pass p23-bridge-recheck: the CCTP route's measured attestation times (one and several) and the approval step's total note.
const BRIDGE_RECHECK_NEW = ['bridge.measuredAttestation.one', 'bridge.measuredAttestation.many', 'bridge.approve.totalNote'];
// Pass p23-bridge-recheck: the three CCTP sentences that said "about 17 minutes in the measured runs" now give the measured spread.
const CCTP_TIME_CHANGED = ['bridge.cctp.mintStep', 'bridge.cctp.burned', 'bridge.cctp.burnedBlock'];
// Phase 24 item 4 (the iOS second pass): the iOS forms of the two reminder notes (findings 4) and the "an" form of the
// Send scanner sentence (finding 5) are new; the inbox's intro and empty line were reworded (finding 8).
const IOS_FIX_NEW = ['inbox.scheduledNoteIos', 'settings.notifications.limitsIos', 'send.scan.rationaleAn'];
const INBOX_WORDING_CHANGED = ['inbox.intro', 'inbox.empty'];
// Phase 24, the Solana-pass fix slice: the Solana devnet banner (finding 2), the Solana token-fee line on Home (finding 3),
// the Solana devnet readiness line (finding 4) and the two Max sentences for a lowering the fee did not cause (iOS finding 11)
// are new; the inbox's PIN note, the Open-the-inbox hint and Home's Inbox hint were reworded like the intro.
const SOLANA_FIX_NEW = ['banner.solanaDevnet', 'home.solanaTokens.fee', 'readiness.solanaDevnet', 'send.maxAdjustmentGas', 'send.maxAdjustmentBalance'];
const INBOX_NOTES_CHANGED = ['inbox.pinNote', 'settings.openInbox.hint', 'home.link.inbox.hint'];
// Phase 29 item 1 (a): the smart-account worst-case sentence was reworded to state the gas-estimate margin.
const AA_MARGIN_CHANGED = ['send.aa.worstCase'];
// Phase 24, the smart-account trim slice: the smart-account Max's two sentences for a lowering the fee did not cause
// (more gas than Max reserved; a lower balance), the smart-account forms of the two send.* sentences above.
const AA_TRIM_NEW = ['aa.maxAdjustmentGas', 'aa.maxAdjustmentBalance'];
// Pass p24-recheck finding 6: the Solana token-fee line's devnet form is new (the mainnet form keeps the id and says SOL only).
const RECHECK_FIX_NEW = ['home.solanaTokens.feeDevnet'];
// Pass p24-unblock fixes: the Solana token Send link naming its network (finding 5) and the Solana Activity
// sentences for token transfers (finding 2) are new.
const UNBLOCK_FIX_NEW = ['home.solanaToken.send', 'home.solanaToken.send.hint', 'activity.solana.sent', 'activity.solana.sentUnnamed',
  'activity.solana.received', 'activity.solana.receivedUnnamed', 'activity.solana.unknownToken', 'activity.solana.nativeOut', 'activity.solana.nativeIn'];
// Pass p24-solfix2 finding A: an Activity row speaks its fee; under Hide amounts "fee hidden".
const SOLHIST_NEW = ['activity.row.feeHidden'];
// Phase 25 item 3: the gains report's export button, its note, its share-sheet title and its refusal (the profit-and-loss panel).
const GAINS_NEW = ['pnl.export', 'pnl.export.note', 'pnl.export.dialog', 'pnl.export.unavailable'];
// Phase 25 item 2 (feature 99): the risk overview's lines (wallet/insights.ts) are new, every one under "insights.".
const insightsNew = (id) => id.startsWith('insights.');
// Phase 26 item 2 (the app half): the Lend screen's lines, its Home link and its readiness row are new.
const lendNew = (id) => id.startsWith('lend.') || id === 'readiness.lending.title' || id === 'readiness.lending.reason';
// Phase 25 (pass p25-emu1): a token of ENS's pinned ENSv2 .eth registry IS a .eth name — the gallery's collection title and the warning
// on the NFT detail screen, the Send NFT form and the NFT send confirm (wallet/nfts.ts, wallet/send-nft.ts).
// Phase 26 item 4: removing an account forgets its entries in the pending list — the removal dialogs' last sentence and the notice
// when that step did not complete (wallet/pending-transactions.ts removalPendingSentence / removalPendingFailure).
const PENDING_FORGET_NEW = ['accounts.remove.pendingForgotten', 'accounts.remove.pendingNotForgottenTitle', 'accounts.remove.pendingNotForgotten'];
// Pass p25-emu2 finding 9: Home's Dogecoin card without an endpoint says what is needed instead of offering Send (wallet/send.ts).
const DOGE_ENDPOINT_NEW = ['home.dogecoin.noEndpoint'];
// Phase 26 item 3b: the Solana scope of the spending limits — the confirm's sentences, the refusals and the Spending limits
// screen's Solana section (wallet/spending-policy.ts, wallet/spl-tokens.ts, components/SpendingPolicyViews.tsx,
// screens/SpendingLimitsScreen.tsx); every id starts with "spendingSol." and sits in one delimited block at the end of en.ts / es.ts.
const spendingSolNew = (id) => id.startsWith('spendingSol.');
// Pass p26-emu1 fixes: the profit-and-loss sentence when the SOL button is withheld because Solana devnet is on (finding 2;
// screens/PortfolioViews.tsx, wallet/pnl.ts pnlNativeOffer). The two risk-overview lines of finding 1 start with "insights."
// and are covered by insightsNew.
const EMU1_FIX_NEW = ['pnl.solanaDevnet'];
// Pass p26-emu2 fixes: the Kernel renewal confirm's one-operation heading (finding 3), the smart account's label in
// "Your names" (finding 5) (wallet/handle.ts) and the Solana limit's Remove label (finding 9, wallet/spending-policy.ts);
// one delimited block at the end of en.ts / es.ts.
const EMU2_FIX_NEW = ['handle.renew.aaBatch', 'handle.renew.ownerSmart', 'limits.solana.removeLabel'];
// Phase 27 items 2 and 3: the busy line of a smart-account confirm while the checks before the device prompt run
// (wallet/pre-prompt-guard.ts), the spoken label of a "Renew for 28 days" button (wallet/handle.ts) and the Ordinals / Runes
// warning on Bitcoin mainnet's send form and confirm (wallet/send.ts); one delimited block at the end of en.ts / es.ts.
const P27_SCREENS_NEW = ['aa.prePrompt.bundler', 'aa.prePrompt.final', 'handle.renew.buttonLabel', 'send.btc.assetsWarning'];
// What may follow a delimited block that must sit at the end of a table: only further delimited blocks (a later slice's,
// appended after it), then the closing brace — never a loose entry.
const ONLY_BLOCKS_THEN_CLOSE = /^(?:\s*\/\/ ---- BEGIN [^\n]*\n[\s\S]*?\/\/ ---- END [^\n]*----[ \t]*\n)*\s*(\}|\} as const);\s*$/;
// Phase 27 item 1 (Activity): the recipient's row of a Solana Token-2022 transfer that withheld the issuer's transfer fee
// (wallet/solana-activity.ts); one delimited block at the end of en.ts / es.ts.
const P27_ACTIVITY_NEW = ['activity.solana.receivedWithheld', 'activity.solana.receivedUnnamedWithheld'];
// Phase 28 item 1: the busy line of the off-line signing screen for a smart account, at Show and at Submit
// (wallet/pre-prompt-guard.ts coldSignCheckText); one delimited block at the end of en.ts / es.ts.
const P28_PROMPT_NEW = ['coldSign.prePrompt.show', 'coldSign.prePrompt.submit'];
// Phase 28 item 2 (Bitcoin signet): the Developer switch and its notes, the signet banner and Home card line, the Bitcoin
// row while the account's signet address is not on this phone yet, the profit-and-loss and risk-overview lines
// (wallet/bitcoin-signet.ts), and the note on Bitcoin mainnet's send form about the Ethereum banner (pass p27-emu2
// finding 9); one delimited block at the end of en.ts / es.ts.
const BTC_SIGNET_NEW = ['settings.btcSignet.label', 'settings.btcSignet.offNote', 'settings.btcSignet.onNote', 'banner.btcSignet',
  'home.btcSignet.cardLine', 'home.btcSignet.pending', 'home.btcSignet.derive', 'home.btcSignet.deriveFailed', 'receive.btcSignet.pending',
  'send.btc.mainnetNote', 'pnl.btcSignet', 'insights.network.btcSignet'];
// Pass p28-emu1 finding 3: the CCTP mint confirm's line when the mint pays another account than the one sending it
// (wallet/bridge.ts bridgeMintRecipientLine); in the phase 28 item 5 block at the end of en.ts / es.ts.
const P28_FIX_NEW = ['bridge.mint.recipientOther'];
// Pass p28-emu2: the one sentence after a send whose gas limits came from the estimate checked before approval
// (wallet/aa.ts aaGasStandInSentence); in the pass p28-emu2 block at the end of en.ts / es.ts.
const P28_EMU2_NEW = ['aa.gasStandIn.sent'];
// Pass p28-emu3 (the Bridge form): the line above Get quotes and Review while no provider is chosen, and the sentence of a
// quote stopped after BRIDGE_QUOTE_TIMEOUT_MS (wallet/bridge.ts); one delimited block at the end of en.ts / es.ts.
const P28_EMU3_NEW = ['bridge.form.chooseProviderFirst', 'bridge.quote.timeout'];
// Phase 29 item 1 (b) (pass p28-emu5 finding 2): the busy line once the device prompt has returned with an approval
// (wallet/pre-prompt-guard.ts, stage 'approved'); one delimited block at the end of en.ts / es.ts.
const P29_APPROVED_NEW = ['aa.prePrompt.approved'];
// Phase 29 item 2, slice p29-G: the "an earlier operation is still waiting" guard (wallet/aa.ts AaLaneBusyError and
// aaQuoteLaneNotice), the bundlers' refusals for the same cause (describeBundlerLaneRefusal) and the pending card's two
// new lines (wallet/pending-transactions.ts userOpStatusSentence); one delimited block at the end of en.ts / es.ts.
const P29_LANES_NEW = ['aa.lane.busyTitle', 'aa.lane.busy', 'aa.lane.busySigned', 'aa.lane.uncheckedTitle', 'aa.lane.unchecked', 'aa.lane.uncheckedSigned', 'aa.lane.earlier', 'aa.lane.reviewNotice', 'aa.refused.earlierTitle', 'aa.refused.sameNonceProcessing', 'aa.refused.sameNonceWaiting', 'aa.refused.deployWaiting', 'aa.refused.upgradeWaiting', 'aa.refused.tooManyTitle', 'aa.refused.tooMany', 'pending.userop.placeUsed', 'pending.userop.couldStillBeIncluded'];
// Phase 29 item 2, slice p29-H: parallel sends from the Send screen (wallet/aa.ts AaLaneRefusalError,
// AaReservedShortfallError, aaQuoteAlongsideNotice, the funding note and sendAa's two checks of a parallel send); one
// delimited block at the end of en.ts / es.ts.
const P29H_NEW = ['aa.lanes.fullTitle', 'aa.lanes.full', 'aa.lanes.alongside', 'aa.lanes.resendMovedTitle', 'aa.lanes.resendMoved', 'aa.lanes.resendSameWayTitle', 'aa.lanes.resendSameWay', 'aa.lanes.reservedTitle', 'aa.lanes.tokenReserved', 'aa.lanes.reservedNote', 'aa.lanes.wrongWay', 'aa.lanes.wrongPlace'];
// Phase 29 item 2, slice p29-J: the Review line of a send that takes a dropped operation's place (wallet/aa.ts
// aaQuoteDroppedNotice) and the base-unit form of a reserved token amount (reservedTokenAmountText); one delimited
// block at the end of en.ts / es.ts.
const P29J_NEW = ['aa.lanes.takesDroppedPlace', 'aa.lanes.baseUnits'];
// Phase 31 item 2, slice p31-2: the review lines of a grant a dApp requests through ERC-7715 (sessions.ts
// erc7715ReviewWarnings): what the grant does not limit, a token call with only one of its two rules, a large fee budget.
const P31_2_NEW = ['wc.perm.totalNotLimited', 'wc.perm.counterpartyOnly', 'wc.perm.amountOnly', 'wc.perm.operatorOnly', 'wc.perm.largeFeeBudget'];
// Phase 31 item 2, slice p31-2b: the review line of an NFT safe transfer whose recipient is fixed and which has no amount a
// rule can cap (sessions.ts erc7715ReviewWarnings), and the proof screen's refusal of a challenge of exactly 32 bytes
// (proof.ts screenProofChallenge); one delimited block at the end of en.ts / es.ts.
const P31_2B_NEW = ['wc.perm.recipientNoAmount', 'proof.refuse.hashLength'];
// Phase 31 item 3, slice p31-3: the revoke confirm's lines when a revocation waits behind an earlier operation of the
// same permission, or takes a dropped operation's place (sessions.ts revokeFollowsNotice, revokeDroppedNotice); one
// delimited block at the end of en.ts / es.ts.
const P31_3_NEW = ['sessions.revoke.followsInstall', 'sessions.revoke.followsRevocation', 'sessions.revoke.takesDroppedPlace'];
// Phase 31 item 3, slice p31-3b: revoking a permission with an ordinary transaction from the regular account when the
// bundler is the obstacle (sessions.ts checkDirectSessionRevoke and its helpers, SessionsScreen.tsx): the card's offer
// and its reason, the confirm's lines, the refusals, the "being revoked" line; one delimited block at the end of en.ts /
// es.ts.
const P31_3B_NEW = [
  'sessions.direct.local.beingRevoked',
  'sessions.direct.row.txHash',
  'sessions.direct.offer',
  'sessions.direct.why.lanesFull',
  'sessions.direct.why.overdue',
  'sessions.direct.why.unreachable',
  'sessions.direct.why.noBundler',
  'sessions.direct.what',
  'sessions.direct.row.from',
  'sessions.direct.row.to',
  'sessions.direct.payer',
  'sessions.direct.balance',
  'sessions.direct.effect',
  'sessions.direct.key.held',
  'sessions.direct.key.notHeld',
  'sessions.direct.earlierRevocation',
  'sessions.direct.balanceTooSmall',
  'sessions.direct.simulationFailed',
  'sessions.direct.button',
  'sessions.direct.prompt',
  'sessions.direct.sentTitle',
  'sessions.direct.sent',
  'sessions.direct.refusedTitle',
  'sessions.direct.refuse.signer',
  'sessions.direct.refuse.otherAccount',
  'sessions.direct.refuse.eip7702',
  'sessions.direct.refuse.simple',
  'sessions.direct.refuse.notDeployed',
  'sessions.direct.refuse.ownerUnreadable',
  'sessions.direct.refuse.ownerDiffers',
  'sessions.direct.refuse.notEcdsaRoot',
  'sessions.direct.refuse.installPending',
  'sessions.direct.refuse.nothingToRevoke',
  'sessions.direct.refuse.statusUnknown',
  'sessions.direct.refuse.earlierTransaction',
  'sessions.direct.noBundler.heading',
  'sessions.direct.noBundler.hint',
];
// Phase 31 step 7, slice p31-7: the row that names the smart account as the signing account on the typed-data and
// personal_sign sheets of a smart-account connection (WcApprovalSheet.tsx SigningAccountRows); one delimited block at
// the end of en.ts / es.ts.
const P31_7_NEW = ['wc.signingSmart'];
// Phase 31, slice p31-10: the title and the two sentences of a "nonce too low" answer whose transaction could not then be
// looked up by its hash (broadcast-outcome.ts, send.ts broadcastRecorded); one delimited block at the end of en.ts / es.ts.
const P31_10_NEW = ['broadcast.nonceUsed.title', 'broadcast.tx.nonceUsed', 'broadcast.tx.nonceUsedUnlisted'];
// Phase 32, slice p32-1i (pass p32-1h finding 2): the first-interaction notice for a sender whose transfers travel in a
// bundler's transaction (wallet/risk.ts firstInteractionLine); one delimited block at the end of en.ts / es.ts.
const P32_1I_NEW = ['risk.first.submittedByOthers'];
// Phase 32, slice p32-1k (pass p32-1h finding 1): the approval sheet's line that says why its approving button cannot be
// pressed yet (components/WcApprovalSheet.tsx, wallet/approval-reach.ts); one delimited block at the end of en.ts / es.ts.
const P32_1K_NEW = ['wc.reach.end', 'wc.reach.top', 'wc.reach.both'];
// Phase 32, slice p32-7e (pass p32-7d finding 2): the sent view's line for a dApp whose name the app does not have, in
// place of "Sent for A dApp." (components/WcApprovalSheet.tsx, wallet/wc-sent.ts); one delimited block at the end of en.ts / es.ts.
const P32_7E_NEW = ['wc.sent.forUnknown'];
// Phase 32, slice p32-7i (slice p32-7g's open question): the approval sheet's line while the wallet is still carrying out
// the answer to an earlier request that has left the queue (components/WcApprovalSheet.tsx, wallet/wc-controller.ts
// detachedKeys); one delimited block at the end of en.ts / es.ts.
const P32_7I_NEW = ['wc.wait.earlier'];
// Phase 33, slice p33-13 (phase 29 finding 1): the sentence the USDC-fee worst-case hint adds when the bound is less than
// one base unit of the token and the maximum shown and approved is one base unit (wallet/token-gas.ts
// erc7677WorstCaseHint); one delimited block at the end of en.ts / es.ts.
const P33_13_NEW = ['tokenGas.erc7677.belowOneUnit'];
// Phase 33, slice p33-21a: the second-attempt refusal for a transaction that no list on this phone holds (the EIP-7702
// set-code and guardian approveWithSig transactions; wallet/broadcast-outcome.ts describeBroadcastOutcome); one delimited
// block at the end of en.ts / es.ts.
const P33_21A_NEW = ['broadcast.handedOverUnlisted'];
// Phase 33, slice p33-25b (pass p33-25a findings 1 and 3): what a screen reader is told when a request sheet opens and
// when its approving button becomes available (components/WcApprovalSheet.tsx, a11y.ts); one delimited block at the end
// of en.ts / es.ts.
const P33_25B_NEW = ['wc.sheet.opening', 'wc.approve.available'];
// The sentence of a change to the account list refused because the stored record cannot be read by this version of the
// app (wallet/accounts.ts accountsUnreadableMessage); one delimited block at the end of en.ts / es.ts.
const ACCOUNTS_UNREADABLE_NEW = ['accounts.listUnreadable', 'accounts.storageReadFailed'];
// The way out of that state in Settings → Accounts: the warning, the reset button, its confirmation and its outcomes
// (components/AccountsSection.tsx, wallet/WalletContext.tsx resetAccountList); one delimited block at the end of en.ts /
// es.ts.
const ACCOUNTS_RESET_NEW = ['accounts.unreadable.notice', 'accounts.unreadable.resetEffect', 'accounts.reset.button', 'accounts.reset.title', 'accounts.reset.body', 'accounts.reset.done.title', 'accounts.reset.done.body', 'accounts.reset.notNeeded', 'accounts.error.reset'];
// The device check before the wipe in Settings: its reason sentence and what a refused check says
// (screens/SettingsScreen.tsx, screens/settings/wipe-flow.ts; checked by scripts/check-wipe-check.mjs).
const WIPE_CHECK_NEW = ['settings.wipe.checkReason', 'settings.wipe.notWiped.title', 'settings.wipe.notWiped.body'];
// The test-network banner that names its scope and the mark on each Bitcoin, Dogecoin and Solana card (App.tsx,
// i18n/banner.ts scopedTestnetBannerText and fundsMarkText, ui/FundsMark.tsx; checked by scripts/check-network-scope.mjs).
// Phase 36, slice 36-44 (register row C-108): the notice for the requests of a connection that ended without the dApp
// ending it, and the two refusals of an approval whose connection is gone or cannot be shown to exist
// (wallet/wc-controller.ts connectionGoneNotice, staleConnectionError); one delimited block after the last WalletConnect
// block of en.ts / es.ts.
const P36_44_NEW = ['wc.connectionGone.removed', 'wc.connectionGone.removedActedOn', 'wc.connectionGone.notSigned', 'wc.connectionGone.unreadable'];
// The titles of the device prompts outside the key vault's file (the system's fingerprint, face or passcode prompt,
// asked through wallet/biometric.ts requireLocalAuth or a read of the recovery phrase), which showed their English in
// both languages before and now follow the app's language; one delimited block at the end of en.ts / es.ts.
const DEVICE_PROMPTS_NEW = [
  'prompt.proof.sign', 'prompt.customNetwork.remove', 'prompt.recovery.sendApprovals', 'prompt.recovery.approveAsGuardian', 'prompt.recovery.submitAsGuardian', 'prompt.passkey.add',
  'prompt.passkey.remove', 'prompt.owner.change', 'prompt.phrase.reveal', 'prompt.upgrade.upgrade', 'prompt.upgrade.undo', 'prompt.sessions.grant',
  'prompt.recurring.approve', 'prompt.subscription.approve', 'prompt.dca.approve', 'prompt.subscription.showKey', 'prompt.sessions.test', 'prompt.spending.over',
  'prompt.spending.loosen', 'prompt.spending.remove', 'prompt.spending.reset', 'prompt.guardians.install', 'prompt.guardians.change', 'prompt.guardians.remove',
  'prompt.guardians.veto', 'prompt.heirs.add', 'prompt.heirs.remove', 'prompt.heirs.veto', 'prompt.approvals.revokeAllowance', 'prompt.approvals.revokeOperator',
  'prompt.pending.speedUp', 'prompt.pending.cancel', 'prompt.revoke.subscription', 'prompt.revoke.recurring', 'prompt.revoke.dca', 'prompt.revoke.session',
  'prompt.send.amount', 'prompt.send.fromSmart', 'prompt.send.fromUpgraded', 'prompt.send.fromRecovered', 'prompt.send.nft', 'prompt.send.nftCount',
  'prompt.send.nftToken', 'prompt.swap.approve', 'prompt.swap.swap', 'prompt.swap.swapSmart', 'prompt.staking.approve', 'prompt.staking.fromSmart',
  'prompt.lend.fromSmart',
  'prompt.bridge.approve', 'prompt.bridge.send', 'prompt.bridge.sendSmart', 'prompt.bridge.mint', 'prompt.bridge.retry', 'prompt.wc.connect',
  'prompt.wc.transaction', 'prompt.wc.batch', 'prompt.wc.session', 'prompt.wc.sign', 'prompt.multisig.submit', 'prompt.multisig.cosign',
  'prompt.lock.unlock', 'prompt.appLock.backup', 'prompt.appLock.passphraseCheck', 'prompt.wallet.loadAccounts', 'prompt.wallet.newAccount', 'prompt.wallet.checkImport',
  'prompt.signet.derive',
];
// The titles of the key vault's own device prompts (wallet/storage.ts PROMPTS and RECORDS_BACKUP_PROMPTS, passed to the
// secure store only as authenticationPrompt), which showed their English in both languages before and now follow the
// app's language; one delimited block after the block of the other device prompts in en.ts / es.ts (checked by
// scripts/check-vault-prompts.mjs).
const VAULT_PROMPTS_NEW = [
  'prompt.vault.protectWrite', 'prompt.vault.protectCheckNewWallet', 'prompt.vault.signFallback', 'prompt.vault.sessionKeyWrite', 'prompt.vault.sessionKeyRead',
  'prompt.vault.checkExisting', 'prompt.vault.importedKeyWrite', 'prompt.vault.importedKeyCheck', 'prompt.vault.importedKeySign', 'prompt.vault.importedKeyReveal',
  'prompt.vault.importedKeyRemove', 'prompt.recordsBackup.export', 'prompt.recordsBackup.import',
];
// The pieces of the one confirm layout (src/ui/ConfirmDetails.tsx and src/ui/FeeTotalRow.tsx): the disclosure's label,
// the exact figure under a shortened fee or total, its hint and its spoken form; one delimited block at the end of
// en.ts / es.ts. Their texts are checked by scripts/check-confirm-pieces.mjs.
const CONFIRM_PIECES_NEW = ['confirm.details', 'confirm.exact', 'confirm.exact.hint', 'confirm.spoken.atMost'];
// The Settings index: the headings of its five new groups and the short values its rows show (the account list that
// cannot be read, the app lock, prices and swaps, the language), with the other settings.* entries near the top of
// en.ts / es.ts; used by screens/SettingsScreen.tsx.
const SETTINGS_INDEX_NEW = [
  'settings.group.accounts', 'settings.group.networks', 'settings.group.connections', 'settings.group.tokens', 'settings.group.prices',
  'settings.index.accounts.unreadable', 'settings.index.lock.pin', 'settings.index.lock.passphrase', 'settings.index.lock.auto',
  'settings.index.lock.off', 'settings.index.prices.fiatOff', 'settings.index.prices.swapsOff', 'settings.index.language.system',
];
// The summary sentences of the one confirm layout (one per kind of confirm, built in src/screens/<screen>/<screen>-summary.ts)
// and the phrases for the account the funds leave (src/wallet/source-phrase.ts); one delimited block after the block of
// the confirm layout's pieces. The wording is the reviewers' (.local design review, English and a Spanish draft); each
// text is pinned below, so a sentence changed by accident is seen.
const CONFIRM_LAYOUT_WORDS = {
  'confirm.source.regular': ['your regular account ({account})', 'tu cuenta normal ({account})'],
  'confirm.source.regularUnnamed': ['your regular account', 'tu cuenta normal'],
  'confirm.source.smart': ['your smart account ({account})', 'tu cuenta inteligente ({account})'],
  'confirm.source.upgraded': ['your upgraded account ({account})', 'tu cuenta mejorada ({account})'],
  'confirm.source.upgradedUnnamed': ['your upgraded account', 'tu cuenta mejorada'],
  'confirm.source.recovered': ['your recovered smart account', 'tu cuenta inteligente recuperada'],
  'confirm.source.multisig': ['the multisig account {name}', 'la cuenta de firma múltiple {name}'],
  'confirm.source.watched': ['the watched address {address}', 'la dirección vigilada {address}'],
  'confirm.summary.lend.approve': ['You allow Aave’s Pool to take exactly {amount} {symbol} from {source} on {network}. Nothing is supplied yet.',
    'Permites que el Pool de Aave tome exactamente {amount} {symbol} de {source} en {network}. Todavía no se deposita nada.'],
  'confirm.summary.lend.supply': ['You supply {amount} to Aave on {network}, from {source}.', 'Depositas {amount} en Aave en {network}, desde {source}.'],
  'confirm.summary.lend.withdraw': ['You withdraw {amount} from Aave on {network}, to {source}.', 'Retiras {amount} de Aave en {network}, a {source}.'],
  'confirm.summary.lend.withdrawAll': ['You withdraw all your {symbol} from Aave on {network} (now {amount}, plus interest until it is included), to {source}.',
    'Retiras todos tus {symbol} de Aave en {network} (ahora {amount}, más los intereses hasta que se incluya), a {source}.'],
  'confirm.summary.staking.approve': ['You allow {contract} to take exactly {amount} {symbol} from {source} on {network}. The next step uses all of it.', 'Permites que {contract} tome exactamente {amount} {symbol} de {source} en {network}. El paso siguiente lo usa todo.'],
  'confirm.summary.staking.action': ['{action} on {network}, from {source}.', '{action} en {network}, desde {source}.'],
  'confirm.summary.handle.prepare': ['You prepare {name}: transaction {index} of {count}, from {source}.', 'Preparas {name}: transacción {index} de {count}, desde {source}.'],
  'confirm.summary.handle.prepareSmart': ['You prepare {name} in one operation, from {source}.', 'Preparas {name} en una sola operación, desde {source}.'],
  'confirm.summary.handle.register': ['You register {name} for {days} days and pay exactly {amount} USDC, from {source}.', 'Registras {name} por {days} días y pagas exactamente {amount} USDC, desde {source}.'],
  'confirm.summary.handle.renewApprove': ['You allow the ENS registrar to take exactly {amount} USDC from {source}. Nothing is renewed yet.', 'Permites que el registrador ENS tome exactamente {amount} USDC de {source}. Todavía no se renueva nada.'],
  'confirm.summary.handle.renew': ['You renew {name} for {days} days and pay exactly {amount} USDC, from {source}.', 'Renuevas {name} por {days} días y pagas exactamente {amount} USDC, desde {source}.'],
  'confirm.summary.handle.reverse': ['You show {name} for this address.', 'Haces que se muestre {name} para esta dirección.'],
  'confirm.summary.handle.subname': ['You point {name} to your smart account.', 'Haces que {name} apunte a tu cuenta inteligente.'],
  'confirm.summary.handle.targetReverse': ['You show {name} for your smart account.', 'Haces que se muestre {name} para tu cuenta inteligente.'],
  'confirm.summary.handle.revoke': ['You remove the USDC approval for the ENS registrar.', 'Eliminas la aprobación de USDC para el registrador ENS.'],
  'confirm.summary.bridge.send': ['You send {amount} from {source} on {network} to {destination}, through {provider}.', 'Envías {amount} desde {source} en {network} a {destination}, a través de {provider}.'],
  'confirm.summary.bridge.approve': ['You allow Circle’s TokenMessengerV2 to take exactly {amount} from {source} on {network}. Nothing is bridged yet.', 'Permites que el TokenMessengerV2 de Circle tome exactamente {amount} de {source} en {network}. Todavía no se transfiere nada.'],
};
const CONFIRM_LAYOUT_NEW = Object.keys(CONFIRM_LAYOUT_WORDS);
const NETWORK_SCOPE_NEW = ['banner.scope.evm', 'banner.scope.othersMain', 'banner.scope.bitcoinTest', 'banner.scope.solanaTest',
  'banner.scope.bitcoinSolanaTest', 'banner.scope.othersMixed', 'network.mark.main', 'network.mark.main.spoken'];
// Phase 29 item 5, slice p29-K (the Spanish sweep): the <T>{…}</T> expressions the slice added. Each is an exported
// constant of a wallet or component module that a screen renders as <T>{CONSTANT}</T> (so the constant itself, which
// older suites read, stays as it is), or a choice between two literals or constants that keeps a source text an older
// suite pins. scripts/check-i18n-coverage.mjs proves that every text such an expression can render is an English entry.
const P29K_T_EXPRS = new Set([
  'MULTISIG_SWITCHER_LINE', 'SWITCHER_IMPORTED_LINE', 'WATCH_ONLY_SWITCHER_LINE',
  "sendNote ? '.' : ', and Send starts a token transfer.'", 'QR_NO_CAMERA_MESSAGE',
  'PORTFOLIO_WATCHED_NOTE', 'PORTFOLIO_NOT_COUNTED_NOTE', 'PORTFOLIO_ROUNDING_NOTE',
  'SUBSCRIPTION_KEY_CLIPBOARD_WARNING',
]);
// Phase 29 item 5, slice p29-L (the Spanish sweep, second part): the <T>{…}</T> expressions that slice added, on the
// same terms as the p29-K ones above (an exported constant rendered as <T>{CONSTANT}</T>, so the constant that older
// suites read stays as it is; scripts/check-i18n-coverage.mjs proves that each one renders an English entry).
// Slice p29-N: the <T>{…}</T> expressions that slice added, on the same terms (the note field's privacy line and the
// switcher's scroll hint, exported constants older suites read).
const P29N_T_EXPRS = new Set(['SWITCHER_SCROLL_HINT']);
// Slice p29-P: the Portfolio screen's note on its bounded reads, an exported constant check-portfolio reads.
const P29P_T_EXPRS = new Set(['PORTFOLIO_READS_NOTE']);
const P29L_T_EXPRS = new Set([
  'WC_SENT_PENDING_LINE', 'WC_SENT_TIMEOUT_LINE', 'KERNEL_BUNDLER_NOTE', 'SESSIONS_INSTALL_MODE_NOTE', 'IDENTITY_RISK_SWITCH_LABEL',
  'APPROVALS_EXPLAINER', 'NO_ENDPOINT_NOTE',
  'recurring ? RECURRING_START_NOTE : SUBSCRIPTION_START_NOTE', 'recurring ? RECURRING_AUDIT_NOTE : SUBSCRIPTION_AUDIT_NOTE',
  'DCA_FORM_INTRO', 'DCA_SPENDING_NOTE', 'DCA_START_NOTE', 'DCA_WHILE_OPEN_NOTE', 'DCA_PAY_PROMPT_NOTE', 'DCA_AUDIT_NOTE',
  'DCA_INSTALL_PADDING_NOTE',
  'PASSKEY_EXPLANATION', 'PASSKEY_AUDIT_NOTE', 'PASSKEY_WIPE_NOTE',
  'GUARDIANS_TRADE_OFF', 'HEIR_SIDE_NOTE', 'HEIR_NEW_OWNER_NOTE', 'NEW_WALLET_PAYS_NOTE', 'GUARDIAN_SUBMITS_NOTE',
  'RECOVERY_RECORD_NOTE', 'GUARDIANS_AUDIT_NOTE', 'NO_VETO_ACK_TEXT', 'GUARDIANS_MAINNET_ACK', 'HEIRS_ON_GUARDIANS_NOTE', 'PROPOSAL_DISCOVERY_NOTE',
  'OWNER_ROTATION_IMPORTED_NOT_OFFERED', 'INHERITANCE_REMOVE_NOTE', 'INHERITANCE_ACK_TEXT', 'INHERITANCE_PRODUCTION_NEEDS',
]);
const NFT_ENS_NEW = ['nft.ens.collection', 'nft.ens.is', 'nft.ens.isUnchecked', 'nft.ens.handover', 'nft.ens.resolver', 'nft.ens.expiry',
  'nft.ens.expired', 'nft.ens.stale', 'nft.ens.reading', 'nft.ens.unread'];
{
  // Phase 22 polish: the passphrase forms of the app-lock notes are new too.
  const LOCK_KIND_NEW = ['inbox.passphraseNote', 'settings.autoLock.hintWithPassphrase', 'settings.autoLock.withPassphraseNote',
    'settings.screenProtection.withPassphrase', 'settings.notifications.offWithPassphrase'];
  // Phase 23 item 5: the readiness row of off-line signing for a smart account is new too.
  const COLD_AA_NEW = ['readiness.cold-aa.title', 'readiness.cold-aa.reason'];
  // Phase 24 item 1: the readiness row of Solana token sends is new too.
  const SPL_TOKENS_NEW = ['readiness.spl-tokens.title', 'readiness.spl-tokens.reason'];
  // Phase 23 item 6: the wallet handle's screen and its readiness row are new too.
  const handleNew = (id) => id.startsWith('handle.') || id === 'readiness.wallet-handle.title' || id === 'readiness.wallet-handle.reason';
  // Phase 23 (the bounded-broadcast follow-ups): the open-outcome forms of the
  // broadcast sentences (an HTTP 5xx or a dropped connection, not a timeout).
  const BROADCAST_OPEN_NEW = ['broadcast.open.title', 'broadcast.tx.open', 'broadcast.tx.openUnlisted', 'broadcast.userop.open',
    'broadcast.userop.openUnlisted', 'broadcast.open'];
  // The later entries, by the named group each belongs to (every list above, and the prefix groups).
  const LATER_LISTS = [LOCK_KIND_NEW, COLD_AA_NEW, SPL_TOKENS_NEW, BROADCAST_OPEN_NEW, THIRD_PASS_NEW, PERIOD_NEW, BRIDGE_MINT_NEW, BUILD_FIX_NEW,
    BRIDGE_RECHECK_NEW, NAVBAR_FIX_NEW, IOS_FIX_NEW, SOLANA_FIX_NEW, AA_TRIM_NEW, RECHECK_FIX_NEW, UNBLOCK_FIX_NEW, SOLHIST_NEW, GAINS_NEW, NFT_ENS_NEW,
    PENDING_FORGET_NEW, DOGE_ENDPOINT_NEW, EMU1_FIX_NEW, EMU2_FIX_NEW, P27_SCREENS_NEW, P27_ACTIVITY_NEW, P28_PROMPT_NEW, BTC_SIGNET_NEW, P28_FIX_NEW,
    P28_EMU3_NEW, P28_EMU2_NEW, P29_APPROVED_NEW, P29_LANES_NEW, P29H_NEW, P29J_NEW, P31_2_NEW, P31_2B_NEW, P31_3_NEW, P31_3B_NEW, P31_7_NEW, P31_10_NEW,
    P32_1I_NEW, P32_1K_NEW, P32_7E_NEW, P32_7I_NEW, P33_13_NEW, P33_21A_NEW, P33_25B_NEW, ACCOUNTS_UNREADABLE_NEW, ACCOUNTS_RESET_NEW, WIPE_CHECK_NEW, NETWORK_SCOPE_NEW, REMOVABLE_MODULE_NEW, P36_44_NEW, DEVICE_PROMPTS_NEW,
    VAULT_PROMPTS_NEW, CONFIRM_PIECES_NEW, SETTINGS_INDEX_NEW, CONFIRM_LAYOUT_NEW];
  const isLater = (id) => id.startsWith('settings.language.') || handleNew(id) || insightsNew(id) || spendingSolNew(id) || lendNew(id) || LATER_LISTS.some((l) => l.includes(id));
  // Every entry is accounted for: migrated (by id; its English is not compared), or in one of the named groups whose own
  // checks below look after it. A new entry is added to a group here; nothing is added to the fixture any more.
  const unaccounted = EN_IDS.filter((id) => !MIGRATED_IDS.has(id) && !isLater(id));
  const gone = [...MIGRATED_IDS].filter((id) => !(id in en));
  check(`every English entry is one of the ${MIGRATED_IDS.size} recorded as migrated (by id) or belongs to a named group of later entries, and every migrated id is still in the table`,
    unaccounted.length === 0 && gone.length === 0, [...unaccounted.map((id) => `${id}: in no group`), ...gone.map((id) => `${id}: migrated, not in the table`)].slice(0, 5).join('; '));
  const missingLater = LATER_LISTS.flat().filter((id) => !(id in en));
  check('…every id of the named groups is in the table, and the prefix groups (the risk overview, the Solana spending limits, Lend) are not empty',
    missingLater.length === 0 && Object.keys(en).filter(insightsNew).length > 0 && Object.keys(en).filter(spendingSolNew).length > 0 && Object.keys(en).filter(lendNew).length > 0,
    missingLater.join(', '));
  // Phase 26 item 3b: the Solana spending-limit block — 26 ids, each with a Spanish draft that keeps the English placeholders,
  // the block delimited at the end of both tables, and each id named in the four files of the slice.
  {
    const ids = Object.keys(en).filter(spendingSolNew);
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    // The spending limit's gate moved from SpendingPolicyViews.tsx to wallet/spending-gate.ts; both are read.
    const srcs = ['src/wallet/spending-policy.ts', 'src/wallet/spl-tokens.ts', 'src/components/SpendingPolicyViews.tsx', 'src/wallet/spending-gate.ts', 'src/screens/SpendingLimitsScreen.tsx']
      .map((f) => readFileSync(join(APP, f), 'utf8')).join('\n');
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const block = (src) => src.indexOf('// ---- BEGIN phase 26 item 3b') > 0 && src.indexOf('// ---- END phase 26 item 3b ----') > src.indexOf('// ---- BEGIN phase 26 item 3b');
    check('phase 26 item 3b: the 26 Solana spending-limit ids, each with a Spanish draft keeping its placeholders, in one delimited block of each table, each named in the slice\'s files',
      ids.length === 26 && ids.every((id) => typeof es[id] === 'string' && es[id] !== id && ph(es[id]) === ph(en[id]) && srcs.includes(`'${id}'`)) && block(enSrc) && block(esSrc));
  }
  // Pass p26-emu2 fixes: the three new lines, English and Spanish exact, the placeholders matching, the block delimited at
  // the end of both tables, and each id used by its module.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const lastBlock = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN pass p26-emu2 fixes');
      const e = src.lastIndexOf('// ---- END pass p26-emu2 fixes ----');
      // At the end: after its END line only later slices' delimited blocks, then the closing brace (ONLY_BLOCKS_THEN_CLOSE).
      return b > 0 && e > b && EMU2_FIX_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) && ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const handleSrc = readFileSync(join(APP, 'src/wallet/handle.ts'), 'utf8');
    const spendSrc = readFileSync(join(APP, 'src/wallet/spending-policy.ts'), 'utf8');
    check('pass p26-emu2 fixes: the three new ids, English exact, a Spanish draft keeping the placeholders, in one delimited block at the end of each table, each used by its module',
      en['handle.renew.aaBatch'] === 'One operation, all-or-nothing: (1) approve exactly {amount} {symbol} for ENS’s registrar, (2) the renewal of {name} for {days} days. If the renewal would fail, the approval is undone with it.' &&
        en['handle.renew.ownerSmart'] === '{name}’s smart account' && en['limits.solana.removeLabel'] === 'Remove the {symbol} limit on {network}' &&
        EMU2_FIX_NEW.every((id) => typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id])) &&
        lastBlock(enSrc) && lastBlock(esSrc) &&
        handleSrc.includes("'handle.renew.aaBatch'") && handleSrc.includes("'handle.renew.ownerSmart'") && spendSrc.includes("'limits.solana.removeLabel'"));
  }
  // Phase 27 items 2 and 3: the four new lines, English and Spanish exact, the placeholders matching, the block delimited
  // at the end of both tables, and each id used by its module.
  // Phase 27 item 1 (Activity): the two withheld-fee lines, English exact, a Spanish draft keeping the placeholders, in one
  // delimited block of each table (followed only by the closing brace or another pass's delimited block), used by
  // wallet/solana-activity.ts.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const lastBlock = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 27 items 2 and 3');
      const e = src.lastIndexOf('// ---- END phase 27 items 2 and 3 ----');
      return b > 0 && e > b && P27_SCREENS_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) && ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const WANT_EN = {
      'aa.prePrompt.bundler': 'Checking the bundler’s gas estimate before asking you to approve. This can take up to about half a minute; nothing has been signed.',
      'aa.prePrompt.final': 'Running the last checks, then waiting for your approval on this device; nothing has been signed.',
      'handle.renew.buttonLabel': 'Renew {name} for {days} days',
      'send.btc.assetsWarning': 'This wallet does not track Ordinals inscriptions or Runes. An ordinary Bitcoin send, and Max in particular, can spend outputs that hold them, which can give them away to the recipient or to the miner. If this address has ever received an inscription or Runes, do not send from it with this wallet.',
    };
    const WANT_ES = {
      'aa.prePrompt.bundler': 'Comprobando la estimación de gas del bundler antes de pedirte la aprobación. Puede tardar hasta medio minuto; no se ha firmado nada.',
      'aa.prePrompt.final': 'Haciendo las últimas comprobaciones y esperando después tu aprobación en este dispositivo; no se ha firmado nada.',
      'handle.renew.buttonLabel': 'Renovar {name} por {days} días',
      'send.btc.assetsWarning': 'Esta billetera no sigue las inscripciones de Ordinals ni las Runes. Un envío normal de Bitcoin, y Máx. en particular, puede gastar salidas que las contengan, lo que puede entregarlas al destinatario o al minero. Si esta dirección ha recibido alguna vez una inscripción o Runes, no envíes desde ella con esta billetera.',
    };
    const guardSrc = readFileSync(join(APP, 'src/wallet/pre-prompt-guard.ts'), 'utf8');
    const handleSrc = readFileSync(join(APP, 'src/wallet/handle.ts'), 'utf8');
    const sendSrc = readFileSync(join(APP, 'src/wallet/send.ts'), 'utf8');
    check('phase 27 items 2 and 3: the four new ids, English and Spanish exact, the placeholders matching, in one delimited block at the end of each table, each used by its module',
      P27_SCREENS_NEW.every((id) => en[id] === WANT_EN[id] && es[id] === WANT_ES[id] && es[id] !== en[id] && ph(es[id]) === ph(en[id])) &&
        lastBlock(enSrc) && lastBlock(esSrc) &&
        guardSrc.includes("t('aa.prePrompt.bundler')") && guardSrc.includes("t('aa.prePrompt.final')") &&
        handleSrc.includes("t('handle.renew.buttonLabel'") && sendSrc.includes("t('send.btc.assetsWarning')"));
    // The p26-emu2 block's "at the end" rule still refuses a loose entry after its END line (only delimited blocks may follow).
    check('phase 27: a loose entry after a block that must sit at the end is still refused (only later delimited blocks may follow it)',
      !ONLY_BLOCKS_THEN_CLOSE.test("\n  'x.loose': 'Loose',\n} as const;\n") &&
        !ONLY_BLOCKS_THEN_CLOSE.test("\n  // ---- BEGIN later\n  'a.b': 'c',\n  // ---- END later ----\n  'x.loose': 'Loose',\n} as const;\n") &&
        ONLY_BLOCKS_THEN_CLOSE.test("\n  // ---- BEGIN later\n  'a.b': 'c',\n  // ---- END later ----\n} as const;\n") && ONLY_BLOCKS_THEN_CLOSE.test('} as const;\n'));
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 27 item 1 (Activity)');
      const e = src.lastIndexOf('// ---- END phase 27 item 1 (Activity) ----');
      return b > 0 && e > b && P27_ACTIVITY_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        /^\s*((\}|\} as const);\s*$|\/\/ ---- BEGIN )/.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const solSrc = readFileSync(join(APP, 'src/wallet/solana-activity.ts'), 'utf8');
    check('phase 27 item 1 (Activity): the two withheld-fee ids, English exact, a Spanish draft keeping the placeholders, in one delimited block of each table, used by solana-activity.ts',
      en['activity.solana.receivedWithheld'] === 'Received {amount} {asset} from {from}; {fee} {asset} more was withheld in this account’s token account as the issuer’s transfer fee' &&
        en['activity.solana.receivedUnnamedWithheld'] === 'Received {amount} {asset}; {fee} {asset} more was withheld in this account’s token account as the issuer’s transfer fee; the transaction does not name one sender' &&
        P27_ACTIVITY_NEW.every((id) => typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id])) &&
        block(enSrc) && block(esSrc) && P27_ACTIVITY_NEW.every((id) => solSrc.includes(`'${id}'`)));
    // Phase 28 item 1: the two cold-signing busy lines, English exact, a Spanish draft keeping the placeholders (none), in one
    // delimited block of each table (followed only by the closing brace or another pass's delimited block), used by
    // wallet/pre-prompt-guard.ts; neither says an approval prompt follows (none does on that screen).
    const p28Block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 28 item 1');
      const e = src.lastIndexOf('// ---- END phase 28 item 1 ----');
      return b > 0 && e > b && P28_PROMPT_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('phase 28 item 1: the two cold-signing busy lines, English exact, a Spanish draft each, in one delimited block at the end of each table, used by pre-prompt-guard.ts, and neither promises an approval prompt',
      en['coldSign.prePrompt.show'] === 'Checking the spending limits, the bundler’s minimum fee and its gas estimate before the request for the off-line signer is shown. This can take up to about a minute; nothing has been signed or sent.' &&
        en['coldSign.prePrompt.submit'] === 'Checking the signature, the account’s nonce and deployment and the bundler’s minimum fee, then handing the signed operation to the bundler. This phone signs nothing here.' &&
        P28_PROMPT_NEW.every((id) => typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id]) && !/approve/i.test(en[id])) &&
        p28Block(enSrc) && p28Block(esSrc) && P28_PROMPT_NEW.every((id) => guardSrc.includes(`t('${id}')`)));
    check('phase 28 item 1 (mutant): a loose entry after the phase 28 block is refused',
      !p28Block(enSrc.replace('  // ---- END phase 28 item 1 ----\n', "  // ---- END phase 28 item 1 ----\n  'x.loose': 'Loose',\n")));
  }
  // Phase 28 item 2 (Bitcoin signet): the twelve ids, English exact for the claims, a Spanish draft keeping the
  // placeholders, in one delimited block of each table (followed only by the closing brace or another delimited block),
  // each id named in wallet/bitcoin-signet.ts or the screen that shows it.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 28 item 2 (Bitcoin signet)');
      const e = src.lastIndexOf('// ---- END phase 28 item 2 (Bitcoin signet) ----');
      return b > 0 && e > b && BTC_SIGNET_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const users = ['src/wallet/bitcoin-signet.ts', 'src/screens/PortfolioViews.tsx', 'src/wallet/insights.ts']
      .map((f) => readFileSync(join(APP, f), 'utf8')).join('\n');
    check('phase 28 item 2 (Bitcoin signet): the twelve ids, English exact, a Spanish draft keeping the placeholders, in one delimited block at the end of each table, each used',
      en['banner.btcSignet'] === 'TESTNET — Bitcoin signet is on. Amounts are test BTC, not real funds.' &&
        en['settings.btcSignet.label'] === 'Use Bitcoin signet' && en['home.btcSignet.deriveFailed'] === 'The signet address was not worked out. {reason}' &&
        en['pnl.btcSignet'] === 'Profit and loss for BTC is not offered while Bitcoin signet is on: signet BTC has no price.' &&
        BTC_SIGNET_NEW.every((id) => typeof en[id] === 'string' && typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id])) &&
        block(enSrc) && block(esSrc) && BTC_SIGNET_NEW.every((id) => users.includes(`'${id}'`)));
  }
  // Pass p28-emu3 (the Bridge form): the two ids, English exact, a Spanish draft keeping the placeholders and naming the
  // Spanish button labels, in one delimited block of each table (followed only by the closing brace or another delimited
  // block), each used by wallet/bridge.ts; the timeout sentence says nothing was signed or sent.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const bridgeSrc = readFileSync(join(APP, 'src/wallet/bridge.ts'), 'utf8');
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN pass p28-emu3 (the Bridge form)');
      const e = src.lastIndexOf('// ---- END pass p28-emu3 ----');
      return b > 0 && e > b && P28_EMU3_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('pass p28-emu3: the two Bridge form ids, English exact, a Spanish draft each keeping the placeholders, in one delimited block at the end of each table, each used by bridge.ts',
      en['bridge.form.chooseProviderFirst'] === 'Get quotes and Review stay off until you choose a provider under “Choose a provider” above.' &&
        en['bridge.quote.timeout'] === 'The quote was stopped: no answer came within {seconds} seconds. Nothing was signed or sent. Try again in a moment.' &&
        P28_EMU3_NEW.every((id) => typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id])) &&
        [es['bridge.form.getQuotes'], es['send.review'], es['bridge.form.chooseProvider']].every((label) => es['bridge.form.chooseProviderFirst'].includes(label)) &&
        es['bridge.quote.timeout'].includes('No se firmó ni se envió nada.') &&
        block(enSrc) && block(esSrc) && P28_EMU3_NEW.every((id) => bridgeSrc.includes(`t('${id}'`)));
    check('pass p28-emu3 (mutant): a loose entry after the p28-emu3 block is refused',
      !block(enSrc.replace('  // ---- END pass p28-emu3 ----\n', "  // ---- END pass p28-emu3 ----\n  'x.loose': 'Loose',\n")));
  }
  // Phase 29 item 1 (b) (pass p28-emu5 finding 2): the 'approved' busy line, English exact, a Spanish draft that also says
  // nothing has been signed yet, in one delimited block at the end of each table, used by pre-prompt-guard.ts.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const guardSrc = readFileSync(join(APP, 'src/wallet/pre-prompt-guard.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 29 item 1 (b) (pass p28-emu5 finding 2)');
      const e = src.lastIndexOf('// ---- END phase 29 item 1 (b) ----');
      return b > 0 && e > b && P29_APPROVED_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('phase 29 item 1 (b): the approved-stage busy line, English exact, a Spanish draft saying nothing has been signed yet, in one delimited block at the end of each table, used by pre-prompt-guard.ts',
      en['aa.prePrompt.approved'] === 'Approved. Preparing your signing key; this can take several seconds. Nothing has been signed yet.' &&
        es['aa.prePrompt.approved'] === 'Aprobado. Preparando tu clave de firma; puede tardar varios segundos. Todavía no se ha firmado nada.' &&
        block(enSrc) && block(esSrc) && guardSrc.includes("if (stage === 'approved') return t('aa.prePrompt.approved');"));
    check('phase 29 item 1 (b) (mutant): a loose entry after the phase 29 item 1 (b) block is refused',
      !block(esSrc.replace('  // ---- END phase 29 item 1 (b) ----\n', "  // ---- END phase 29 item 1 (b) ----\n  'x.loose': 'Suelto',\n")));
  }
  // The ids "used by wallet/aa.ts" are looked for in aa.ts and in the files it re-exports values from (aa-submit.ts,
  // the submission funnel and the lane guard, and the other modules split out of aa.ts), which are part of the module
  // aa.ts offers. A mutant renames, in those files only, an id that only they use; the check must then fail.
  const aaModuleTexts = () => {
    const aaText = readFileSync(join(APP, 'src/wallet/aa.ts'), 'utf8');
    const specs = valueReexportSpecifiers(aaText);
    return [aaText, ...specs.map((spec) => readFileSync(join(APP, 'src/wallet', spec), 'utf8'))];
  };
  const usedIn = (texts, id) => texts.some((text) => text.includes(`'${id}'`));
  const onlyInParts = (texts, ids, also = '') => ids.find((id) => !texts[0].includes(`'${id}'`) && !also.includes(`'${id}'`) && usedIn(texts.slice(1), id));
  const renamedInParts = (texts, id) => texts.map((text, i) => (i === 0 ? text : text.split(`'${id}'`).join(`'${id}X'`)));
  // Phase 29 item 2, slice p29-G: the guard's lines, the bundlers' refusals and the pending card's two lines, English
  // exact for the sentences the report quotes, every Spanish draft present with the English placeholders, in one
  // delimited block at the end of each table. The refusals after the bundler say only that nothing was sent (the
  // operation was signed); the guard's unsigned forms say nothing was signed or sent. No user-facing line names a
  // "nonce" or a "lane".
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const aaTexts = aaModuleTexts();
    const pendingSrc = readFileSync(join(APP, 'src/wallet/pending-transactions.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 29 item 2, slice p29-G:');
      const e = src.lastIndexOf('// ---- END phase 29 item 2, slice p29-G ----');
      return b > 0 && e > b && P29_LANES_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p29-G: the guard\'s refusal sentence (exact English)',
      en['aa.lane.busy'] === 'An earlier operation from this account is still waiting to be included. Check it under Activity and try again once it is included. Nothing was signed or sent.');
    check('slice p29-G: every id has a Spanish draft (not the English text) with the same placeholders',
      P29_LANES_NEW.every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    const refused = P29_LANES_NEW.filter((id) => id.startsWith('aa.refused.') && !id.endsWith('Title'));
    check('slice p29-G: each bundler-refusal sentence says nothing was sent and never that nothing was signed (English and Spanish)',
      refused.length === 5 && refused.every((id) => en[id].includes('Nothing was sent.') && !/nothing was signed|not signed/i.test(en[id]) && /no se envió nada/i.test(es[id]) && !/no se firmó|no se ha firmado/i.test(es[id])));
    check('slice p29-G: the unsigned guard lines say nothing was signed or sent; the signed forms only that nothing was sent',
      ['aa.lane.busy', 'aa.lane.unchecked'].every((id) => en[id].includes('Nothing was signed or sent.')) &&
        ['aa.lane.busySigned', 'aa.lane.uncheckedSigned'].every((id) => en[id].includes('Nothing was sent.') && !/signed or sent/i.test(en[id])));
    check('slice p29-G: no user-facing line names a nonce or a lane (English and Spanish)',
      P29_LANES_NEW.every((id) => !/\bnonce|\blane|\bcarril/i.test(en[id] + ' ' + es[id])));
    const usedG = (texts) => P29_LANES_NEW.every((id) => usedIn(texts, id) || pendingSrc.includes(`'${id}'`));
    check('slice p29-G: one delimited block at the end of each table, every id used by wallet/aa.ts (with the files it re-exports, aa-submit.ts among them) or wallet/pending-transactions.ts',
      block(enSrc) && block(esSrc) && usedG(aaTexts));
    const partOnlyG = onlyInParts(aaTexts, P29_LANES_NEW, pendingSrc);
    check('slice p29-G (mutant): an id used only in the files aa.ts re-exports (aa-submit.ts and the others), renamed there, is refused',
      partOnlyG !== undefined && !usedG(renamedInParts(aaTexts, partOnlyG)), String(partOnlyG));
    check('slice p29-G (mutant): a loose entry after the slice p29-G block is refused',
      !block(enSrc.replace('  // ---- END phase 29 item 2, slice p29-G ----\n', "  // ---- END phase 29 item 2, slice p29-G ----\n  'x.loose': 'Loose',\n")));
    check('slice p29-G (mutant): an id taken out of the block is refused',
      !block(esSrc.replace("  'pending.userop.couldStillBeIncluded':", "  'pending.userop.couldStillBeIncludedX':")));
  }
  // Phase 29 item 2, slice p29-H: the parallel-send lines, English exact for the sentences the report quotes, every
  // Spanish draft present with the English placeholders, in one delimited block at the end of each table, each id used
  // by wallet/aa.ts. Every refusal says nothing was signed; none names a "nonce" or a "lane"; the cap sentences say
  // "four", which is the cap the code enforces (wallet/lanes.ts MAX_WAITING_PER_ACCOUNT, checked in check-lanes.mjs).
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const aaTexts = aaModuleTexts();
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 29 item 2, slice p29-H:');
      const e = src.lastIndexOf('// ---- END phase 29 item 2, slice p29-H ----');
      return b > 0 && e > b && P29H_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p29-H: the cap refusal (exact English)',
      en['aa.lanes.full'] === 'Four operations from this account are already waiting to be included, which is as many as can wait at the same time. Try again when one of them is included (Activity shows them). Nothing was signed or sent.');
    check('slice p29-H: the Review line of a parallel send (exact English)',
      en['aa.lanes.alongside'] === 'An earlier operation from this account is still waiting to be included. This one goes out alongside it, and either of them may be included first.');
    check('slice p29-H: every id has a Spanish draft (not the English text) with the same placeholders',
      P29H_NEW.every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    check('slice p29-H: every refusal sentence says nothing was signed (English and Spanish)',
      ['aa.lanes.full', 'aa.lanes.resendMoved', 'aa.lanes.resendSameWay', 'aa.lanes.tokenReserved', 'aa.lanes.wrongWay', 'aa.lanes.wrongPlace']
        .every((id) => /Nothing was signed/.test(en[id]) && /No se firmó/.test(es[id])));
    check('slice p29-H: no user-facing line names a nonce or a lane (English and Spanish)',
      P29H_NEW.every((id) => !/\bnonce|\blane|\bcarril/i.test(en[id] + ' ' + es[id])));
    check('slice p29-H: the cap sentences say four (English and Spanish)',
      /^Four operations/.test(en['aa.lanes.full']) && /^Four operations/.test(en['aa.lanes.fullTitle']) && /cuatro operaciones/.test(es['aa.lanes.full']) && /cuatro operaciones/.test(es['aa.lanes.fullTitle']));
    check('slice p29-H: one delimited block at the end of each table, every id used by wallet/aa.ts (with the files it re-exports, aa-submit.ts among them)',
      block(enSrc) && block(esSrc) && P29H_NEW.every((id) => usedIn(aaTexts, id)));
    const partOnlyH = onlyInParts(aaTexts, P29H_NEW);
    check('slice p29-H (mutant): an id used only in the files aa.ts re-exports (aa-submit.ts and the others), renamed there, is refused',
      partOnlyH !== undefined && !P29H_NEW.every((id) => usedIn(renamedInParts(aaTexts, partOnlyH), id)), String(partOnlyH));
    check('slice p29-H (mutant): a loose entry after the slice p29-H block is refused',
      !block(enSrc.replace('  // ---- END phase 29 item 2, slice p29-H ----\n', "  // ---- END phase 29 item 2, slice p29-H ----\n  'x.loose': 'Loose',\n")));
    check('slice p29-H (mutant): an id taken out of the block is refused',
      !block(esSrc.replace("  'aa.lanes.wrongPlace':", "  'aa.lanes.wrongPlaceX':")));
  }
  // Phase 29 item 2, slice p29-J: the Review line of a send that takes a dropped operation's place and the base-unit
  // form of a reserved token amount, English exact, every Spanish draft present with the English placeholders, in one
  // delimited block at the end of each table, each id used by wallet/aa.ts; no "nonce" or "lane". The changed token
  // sentence of slice p29-H keeps its id and its block, now with amounts that carry their own unit.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const aaTexts = aaModuleTexts();
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 29 item 2, slice p29-J:');
      const e = src.lastIndexOf('// ---- END phase 29 item 2, slice p29-J ----');
      return b > 0 && e > b && P29J_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p29-J: the Review line of a send that takes a dropped operation\'s place (exact English)',
      en['aa.lanes.takesDroppedPlace'] === 'An earlier operation from this account, {hash}, listed under Pending on this phone in Activity, has not been included and is most likely dropped. This send takes its place in the account’s order, so only one of the two can be included: once this send is included, the earlier one can never be included.');
    check('slice p29-J: the reserved token sentence and the base-unit form (exact English); the sentence carries no unit of its own',
      en['aa.lanes.tokenReserved'] === 'Part of this account’s {symbol} is set aside for its operations that are still waiting to be included: {reserved}. At most {available} can be sent now. Nothing was signed or sent.' &&
        en['aa.lanes.baseUnits'] === '{amount} base units' && !/base units|unidades base/.test(en['aa.lanes.tokenReserved'] + es['aa.lanes.tokenReserved']));
    check('slice p29-J: every id has a Spanish draft (not the English text) with the same placeholders',
      [...P29J_NEW, 'aa.lanes.tokenReserved'].every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    check('slice p29-J: no user-facing line names a nonce or a lane (English and Spanish)',
      P29J_NEW.every((id) => !/\bnonce|\blane|\bcarril/i.test(en[id] + ' ' + es[id])));
    check('slice p29-J: one delimited block at the end of each table, every id used by wallet/aa.ts (with the files it re-exports, aa-submit.ts among them)',
      block(enSrc) && block(esSrc) && P29J_NEW.every((id) => usedIn(aaTexts, id)));
    const partOnlyJ = onlyInParts(aaTexts, P29J_NEW);
    check('slice p29-J (mutant): an id used only in the files aa.ts re-exports (aa-submit.ts and the others), renamed there, is refused',
      partOnlyJ !== undefined && !P29J_NEW.every((id) => usedIn(renamedInParts(aaTexts, partOnlyJ), id)), String(partOnlyJ));
    check('slice p29-J (mutant): a loose entry after the slice p29-J block is refused',
      !block(enSrc.replace('  // ---- END phase 29 item 2, slice p29-J ----\n', "  // ---- END phase 29 item 2, slice p29-J ----\n  'x.loose': 'Loose',\n")));
    check('slice p29-J (mutant): an id taken out of the block is refused',
      !block(esSrc.replace("  'aa.lanes.baseUnits':", "  'aa.lanes.baseUnitsX':")));
  }
  // Phase 31 item 2, slice p31-2: the review lines of a grant a dApp requests through ERC-7715, in one delimited block
  // at the end of each table, every Spanish draft present with the English placeholders, each id used by
  // wallet/sessions.ts. The English is pinned in check-sessions.mjs.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sessionsSrc = readFileSync(join(APP, 'src/wallet/sessions.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 31 item 2, slice p31-2:');
      const e = src.lastIndexOf('// ---- END phase 31 item 2, slice p31-2 ----');
      return b > 0 && e > b && P31_2_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p31-2: every id has a Spanish draft (not the English text) with the same placeholders',
      P31_2_NEW.every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    check('slice p31-2: one delimited block at the end of each table, every id used by wallet/sessions.ts',
      block(enSrc) && block(esSrc) && P31_2_NEW.every((id) => sessionsSrc.includes(`'${id}'`)));
    check('slice p31-2 (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.perm.amountOnly':", "  'wc.perm.amountOnlyX':")));
  }
  // Phase 31 item 2, slice p31-2b: the review line of an NFT safe transfer with no amount to cap and the proof screen's
  // refusal of a 32-byte challenge, in their own delimited block after slice p31-2's, each Spanish draft present with
  // the English placeholders, each id used by its module (wallet/sessions.ts, wallet/proof.ts). The English is pinned in
  // check-sessions.mjs and check-proof.mjs.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sessionsSrc = readFileSync(join(APP, 'src/wallet/sessions.ts'), 'utf8');
    const proofSrc = readFileSync(join(APP, 'src/wallet/proof.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 31 item 2, slice p31-2b:');
      const e = src.lastIndexOf('// ---- END phase 31 item 2, slice p31-2b ----');
      return b > 0 && e > b && P31_2B_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p31-2b: each id has a Spanish draft (not the English text) with the same placeholders',
      P31_2B_NEW.every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    check('slice p31-2b: one delimited block at the end of each table, each id used by its module (wallet/sessions.ts, wallet/proof.ts)',
      block(enSrc) && block(esSrc) && sessionsSrc.includes("'wc.perm.recipientNoAmount'") && proofSrc.includes("t('proof.refuse.hashLength')"));
    check('slice p31-2b (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.perm.recipientNoAmount':", "  'wc.perm.recipientNoAmountX':")) &&
        !block(esSrc.replace("  'proof.refuse.hashLength':", "  'proof.refuse.hashLengthX':")));
  }
  // Phase 31 item 3, slice p31-3: the revoke confirm's three lines, in their own delimited block after slice p31-2b's,
  // each Spanish draft present with the English placeholders, each id used by wallet/sessions.ts. The English is pinned
  // in check-lanes.mjs.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sessionsSrc = readFileSync(join(APP, 'src/wallet/sessions.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 31 item 3, slice p31-3:');
      const e = src.lastIndexOf('// ---- END phase 31 item 3, slice p31-3 ----');
      return b > 0 && e > b && P31_3_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p31-3: each id has a Spanish draft (not the English text) with the same placeholders',
      P31_3_NEW.every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    check('slice p31-3: one delimited block at the end of each table, each id used by wallet/sessions.ts',
      block(enSrc) && block(esSrc) && P31_3_NEW.every((id) => sessionsSrc.includes(`'${id}'`)));
    check('slice p31-3 (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'sessions.revoke.followsInstall':", "  'sessions.revoke.followsInstallX':")) &&
        !block(esSrc.replace("  'sessions.revoke.takesDroppedPlace':", "  'sessions.revoke.takesDroppedPlaceX':")));
  }
  // Phase 31 item 3, slice p31-3b: the direct revocation's lines, in their own delimited block after slice p31-3's,
  // each Spanish draft present with the English placeholders, each id used by wallet/sessions.ts or the Sessions
  // screen. The English is pinned in check-direct-revoke.mjs.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const users = readFileSync(join(APP, 'src/wallet/sessions.ts'), 'utf8') + readFileSync(join(APP, 'src/screens/SessionsScreen.tsx'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 31 item 3, slice p31-3b:');
      const e = src.lastIndexOf('// ---- END phase 31 item 3, slice p31-3b ----');
      return b > 0 && e > b && P31_3B_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p31-3b: each id has a Spanish draft (not the English text) with the same placeholders',
      P31_3B_NEW.every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    check('slice p31-3b: one delimited block at the end of each table, each id used by wallet/sessions.ts or the Sessions screen',
      block(enSrc) && block(esSrc) && P31_3B_NEW.every((id) => users.includes(`'${id}'`)));
    check('slice p31-3b (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'sessions.direct.offer':", "  'sessions.direct.offerX':")) &&
        !block(esSrc.replace("  'sessions.direct.refuse.installPending':", "  'sessions.direct.refuse.installPendingX':")));
  }
  // Phase 31 step 7, slice p31-7: the signing smart account's row, in its own delimited block after slice p31-3b's,
  // with its Spanish draft, used by the approval sheet.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sheet = wcSheetText();
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 31 step 7, slice p31-7:');
      const e = src.lastIndexOf('// ---- END phase 31 step 7, slice p31-7 ----');
      return b > 0 && e > b && P31_7_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p31-7: the English and the Spanish draft of the signing smart account\'s row',
      en['wc.signingSmart'] === 'Signing smart account' && es['wc.signingSmart'] === 'Cuenta inteligente que firma');
    check('slice p31-7: one delimited block at the end of each table; the sheet uses the row by its English',
      block(enSrc) && block(esSrc) && sheet.includes('<Field label="Signing smart account"'));
    check('slice p31-7 (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.signingSmart':", "  'wc.signingSmartX':")) && !block(esSrc.replace("  'wc.signingSmart':", "  'wc.signingSmartX':")));
  }
  // Phase 32, slice p32-1i: the first-interaction sentence for a sender whose transfers travel in a bundler's
  // transaction, in its own delimited block at the end of each table, with its Spanish draft, used by wallet/risk.ts.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const riskSrc = readFileSync(join(APP, 'src/wallet/risk.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 32, slice p32-1i:');
      const e = src.lastIndexOf('// ---- END phase 32, slice p32-1i ----');
      return b > 0 && e > b && P32_1I_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p32-1i: the English and the Spanish draft of the sentence; both keep the advice to check every character',
      en['risk.first.submittedByOthers'] === 'The wallet cannot tell whether you have sent to this address before: anyone can fake the record of a token transfer, so the wallet trusts such a record only in a transaction your account sent itself, and transfers made through a bundler are in the bundler’s transaction. Treat this as your first time sending to it and double-check every character of the address.' &&
        es['risk.first.submittedByOthers'] === 'La billetera no puede saber si ya has enviado antes a esta dirección: cualquiera puede falsificar el registro de una transferencia de tokens, así que la billetera solo se fía de ese registro en una transacción que tu cuenta envió ella misma, y las transferencias hechas a través de un bundler van en la transacción del bundler. Trátalo como la primera vez que le envías algo y revisa cada carácter de la dirección.' &&
        en['risk.first.submittedByOthers'].endsWith('double-check every character of the address.') && es['risk.first.submittedByOthers'].endsWith('revisa cada carácter de la dirección.'));
    check('slice p32-1i: one delimited block at the end of each table; wallet/risk.ts names the id',
      block(enSrc) && block(esSrc) && riskSrc.includes("t('risk.first.submittedByOthers')"));
    check('slice p32-1i (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'risk.first.submittedByOthers':", "  'risk.first.submittedByOthersX':")) && !block(esSrc.replace("  'risk.first.submittedByOthers':", "  'risk.first.submittedByOthersX':")));
  }
  // Phase 32, slice p32-1k: the three lines of the approval sheet's footer, in their own delimited block at the end of
  // each table, with their Spanish drafts, used by components/WcApprovalSheet.tsx.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sheetSrc = wcSheetText();
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 32, slice p32-1k:');
      const e = src.lastIndexOf('// ---- END phase 32, slice p32-1k ----');
      return b > 0 && e > b && P32_1K_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p32-1k: the English lines and their Spanish drafts',
      en['wc.reach.end'] === 'Scroll to the end of this request to approve it.' &&
        en['wc.reach.top'] === 'This request changed while it was open. Scroll back up to its top to approve it.' &&
        en['wc.reach.both'] === 'This request changed while it was open. Scroll back up to its top, then down to its end, to approve it.' &&
        es['wc.reach.end'] === 'Desplaza esta solicitud hasta el final para poder aprobarla.' &&
        es['wc.reach.top'] === 'Esta solicitud cambió mientras estaba abierta. Desplázala de nuevo hasta el principio para poder aprobarla.' &&
        es['wc.reach.both'] === 'Esta solicitud cambió mientras estaba abierta. Desplázala de nuevo hasta el principio y después hasta el final para poder aprobarla.');
    check('slice p32-1k: one delimited block at the end of each table; the sheet names the three ids in one table of its own',
      block(enSrc) && block(esSrc) &&
        sheetSrc.includes("const REACH_LINE_IDS = {\n  end: 'wc.reach.end',\n  top: 'wc.reach.top',\n  both: 'wc.reach.both',\n} as const;") &&
        sheetSrc.includes('t(REACH_LINE_IDS[reach.missing])'));
    check('slice p32-1k (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.reach.top':", "  'wc.reach.topX':")) && !block(esSrc.replace("  'wc.reach.both':", "  'wc.reach.bothX':")));
  }
  // Phase 32, slice p32-7e: the sent view's line for a dApp whose name the app does not have, in its own delimited block
  // at the end of each table, with its Spanish draft, used by components/WcApprovalSheet.tsx in place of "Sent for {name}."
  // when the name is the controller's fallback (wallet/wc-sent.ts, WC_UNKNOWN_DAPP_NAME).
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sheetSrc = wcSheetText();
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 32, slice p32-7e:');
      const e = src.lastIndexOf('// ---- END phase 32, slice p32-7e ----');
      return b > 0 && e > b && P32_7E_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p32-7e: the English line and its Spanish draft; neither has a placeholder for the name',
      en['wc.sent.forUnknown'] === 'Sent for a dApp whose name is not known.' &&
        es['wc.sent.forUnknown'] === 'Enviado a petición de una dApp cuyo nombre no se conoce.' &&
        !/\{/.test(en['wc.sent.forUnknown']) && !/\{/.test(es['wc.sent.forUnknown']));
    check('slice p32-7e: one delimited block at the end of each table; the sent view uses the line exactly when the name is the fallback, and "Sent for {name}." otherwise',
      block(enSrc) && block(esSrc) &&
        sheetSrc.includes("{result.dappName === WC_UNKNOWN_DAPP_NAME ? t('wc.sent.forUnknown') : t('wc.sent.for', { name: result.dappName })}"));
    check('slice p32-7e (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.sent.forUnknown':", "  'wc.sent.forUnknownX':")) && !block(esSrc.replace("  'wc.sent.forUnknown':", "  'wc.sent.forUnknownX':")));
  }
  // Phase 32, slice p32-7i: the approval sheet's line while an earlier answer is still being carried out, in its own
  // delimited block at the end of each table, with its Spanish draft, used by components/WcApprovalSheet.tsx.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sheetSrc = wcSheetText();
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 32, slice p32-7i:');
      const e = src.lastIndexOf('// ---- END phase 32, slice p32-7i ----');
      return b > 0 && e > b && P32_7I_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p32-7i: the English line and its Spanish draft; both say that Reject works and what to do if the line stays',
      en['wc.wait.earlier'] === 'The wallet is still carrying out your answer to an earlier request, so this one cannot be approved yet. Reject works now. If this line stays for several minutes, check Activity for anything that was sent, then close the app and open it again.' &&
        es['wc.wait.earlier'] === 'La billetera todavía está llevando a cabo tu respuesta a una solicitud anterior, así que esta aún no se puede aprobar. Rechazar funciona ya. Si esta línea sigue aquí varios minutos, revisa en Actividad si algo se envió y después cierra la aplicación y ábrela de nuevo.' &&
        en['wc.wait.earlier'].includes(`${en['common.reject']} works now`) && es['wc.wait.earlier'].includes(`${es['common.reject']} funciona ya`) &&
        en['wc.wait.earlier'].includes(en['home.link.activity']) && es['wc.wait.earlier'].includes(es['home.link.activity']));
    check('slice p32-7i: one delimited block at the end of each table; the sheet draws the line only while an earlier answer is running, holds its approving buttons back with it, and refuses a tap that arrives before the render',
      block(enSrc) && block(esSrc) &&
        sheetSrc.includes("const waitLine = earlierAnswerRunning ? t('wc.wait.earlier') : null;") &&
        sheetSrc.includes('const approveLocked = identityLocked || !reach.allowed || earlierAnswerRunning;') &&
        sheetSrc.includes('if (!endReachedNow() || earlierAnswerRunning) return;') &&
        sheetSrc.includes('if (endReachedNow() && !earlierAnswerRunning) void onApprove(null, false, connectAs, undefined, identityAck);') &&
        sheetSrc.includes('{frame.waitLine !== null ? (') &&
        !/onReject=\{[^}]*earlierAnswerRunning/.test(sheetSrc));
    check('slice p32-7i (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.wait.earlier':", "  'wc.wait.earlierX':")) && !block(esSrc.replace("  'wc.wait.earlier':", "  'wc.wait.earlierX':")));
  }
  // Phase 33, slice p33-13: the sentence the USDC-fee worst-case hint adds when the maximum is one base unit, in its own
  // delimited block at the end of each table, with its Spanish draft, used by wallet/token-gas.ts erc7677WorstCaseHint.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const tgSrc = readFileSync(join(APP, 'src/wallet/token-gas.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 33, slice p33-13:');
      const e = src.lastIndexOf('// ---- END phase 33, slice p33-13 ----');
      return b > 0 && e > b && P33_13_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p33-13: the English sentence and its Spanish draft, each with the token symbol and the one-unit amount',
      en['tokenGas.erc7677.belowOneUnit'] === 'At this gas price that worst case is less than the smallest unit of {symbol}, so the maximum shown and approved is one smallest unit, {min} {symbol}, and that is the figure the final terms are checked against.' &&
        es['tokenGas.erc7677.belowOneUnit'] === 'Con este precio del gas, ese peor caso es menor que la unidad más pequeña de {symbol}, así que el máximo mostrado y aprobado es una unidad mínima, {min} {symbol}, y esa es la cifra con la que se comparan las condiciones finales.');
    check('slice p33-13: one delimited block at the end of each table; the hint adds the sentence only when the bound at the quote is 0',
      block(enSrc) && block(esSrc) &&
        tgSrc.includes("  if (tokenGas.erc7677?.boundAtQuote !== 0n) return hint;\n  const unit = t('tokenGas.erc7677.belowOneUnit', {"));
    check('slice p33-13 (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'tokenGas.erc7677.belowOneUnit':", "  'tokenGas.erc7677.belowOneUnitX':")) &&
        !block(esSrc.replace("  'tokenGas.erc7677.belowOneUnit':", "  'tokenGas.erc7677.belowOneUnitX':")));
  }
  // Phase 33, slice p33-21a: the second-attempt refusal for a transaction that no list on this phone holds, in its own
  // delimited block at the end of each table, with its Spanish draft, used by wallet/broadcast-outcome.ts
  // describeBroadcastOutcome for a BroadcastAlreadyHandedOverError whose `listed` is false.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 33, slice p33-21a:');
      const e = src.lastIndexOf('// ---- END phase 33, slice p33-21a ----');
      return b > 0 && e > b && P33_21A_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p33-21a: the English sentence is the message of the refusal for an unlisted transaction, names no list on this phone, and has a Spanish draft that names none either',
      en['broadcast.handedOverUnlisted'] === new bcast.BroadcastAlreadyHandedOverError('0x01', { listed: false }).message &&
        en['broadcast.handedOverUnlisted'] === 'This transaction was already handed to the network endpoint once and whether it was accepted is still unknown, so this wallet did not hand it over a second time. Look the transaction up in a block explorer before sending anything again.' &&
        es['broadcast.handedOverUnlisted'] === 'Esta transacción ya se entregó una vez al punto de conexión de red y todavía no se sabe si se aceptó, así que esta billetera no la entregó una segunda vez. Busca la transacción en un explorador de bloques antes de volver a enviar nada.' &&
        !/Pending on this phone/.test(en['broadcast.handedOverUnlisted'] + es['broadcast.handedOverUnlisted']));
    // The describer's choice by behaviour: only `listed: false` takes the unlisted sentence (not a missing, true or
    // other value), under the one title.
    const describedAs = (listed) => bcast.describeBroadcastOutcome(listed === undefined ? { name: 'BroadcastAlreadyHandedOverError' } : { name: 'BroadcastAlreadyHandedOverError', listed });
    check('slice p33-21a: one delimited block at the end of each table; the describer uses it only for an error whose listed is false',
      block(enSrc) && block(esSrc) && describedAs(false).detail === en['broadcast.handedOverUnlisted'] &&
        [undefined, true, 'no', 0, null].every((v) => describedAs(v).detail === en['broadcast.handedOver'] && describedAs(v).title === en['broadcast.handedOver.title']) &&
        describedAs(false).title === en['broadcast.handedOver.title']);
    const listedDefault = bcast.describeBroadcastOutcome(new bcast.BroadcastAlreadyHandedOverError('0x01'));
    const unlistedOne = bcast.describeBroadcastOutcome(new bcast.BroadcastAlreadyHandedOverError('0x01', { listed: false }));
    check('slice p33-21a: a refusal without the option keeps the listed sentence; with listed false it takes the unlisted one, both under the same title',
      listedDefault.detail === en['broadcast.handedOver'] && unlistedOne.detail === en['broadcast.handedOverUnlisted'] &&
        listedDefault.title === unlistedOne.title && new bcast.BroadcastAlreadyHandedOverError('0x01', { listed: false }).message === en['broadcast.handedOverUnlisted'] &&
        new bcast.BroadcastAlreadyHandedOverError('0x01').message === en['broadcast.handedOver']);
    check('slice p33-21a (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'broadcast.handedOverUnlisted':", "  'broadcast.handedOverUnlistedX':")) &&
        !block(esSrc.replace("  'broadcast.handedOverUnlisted':", "  'broadcast.handedOverUnlistedX':")));
  }
  // Phase 33, slice p33-25b: the two sentences a screen reader is told on the approval sheet (when a request sheet opens,
  // and when its approving button becomes available), in their own delimited block at the end of each table, with their
  // Spanish drafts, used by src/a11y.ts (sheetOpeningSpokenLabel) and components/WcApprovalSheet.tsx (ApproveButton).
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const a11ySrc = readFileSync(join(APP, 'src/a11y.ts'), 'utf8');
    const sheetSrc = wcSheetText();
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 33, slice p33-25b:');
      const e = src.lastIndexOf('// ---- END phase 33, slice p33-25b ----');
      return b > 0 && e > b && P33_25B_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    check('slice p33-25b: the English sentences and their Spanish drafts, with the same placeholders',
      en['wc.sheet.opening'] === 'New request: {title}. {line}' && es['wc.sheet.opening'] === 'Nueva solicitud: {title}. {line}' &&
        en['wc.approve.available'] === '{button} is available now.' && es['wc.approve.available'] === '{button} ya está disponible.' &&
        P33_25B_NEW.every((id) => ph(en[id]) === ph(es[id])));
    check('slice p33-25b: one delimited block at the end of each table; each id is used where the slice says',
      block(enSrc) && block(esSrc) && a11ySrc.includes("t('wc.sheet.opening', { title, line })") &&
        sheetSrc.includes("t('wc.approve.available', { button: shownTitle })"));
    check('slice p33-25b (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.sheet.opening':", "  'wc.sheet.openingX':")) && !block(esSrc.replace("  'wc.approve.available':", "  'wc.approve.availableX':")));
  }
  // Slice 36-44: the notice for the requests of a connection that ended without the dApp ending it, and the two
  // refusals of an approval whose connection is gone or cannot be shown to exist, in English with their Spanish drafts,
  // in one delimited block after the last WalletConnect block of each table, used by wallet/wc-controller.ts.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const controllerSrc = readFileSync(join(APP, 'src/wallet/wc-controller.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 36, slice 36-44:');
      const e = src.lastIndexOf('// ---- END phase 36, slice 36-44 ----');
      const previous = src.lastIndexOf('// ---- END phase 33, slice p33-25b ----');
      return b > 0 && e > b && previous > 0 && src.slice(src.indexOf('\n', previous) + 1).startsWith('  // ---- BEGIN phase 36, slice 36-44:') &&
        P36_44_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const WANT = {
      'wc.connectionGone.removed': [
        'Disconnected from {name}; its {count} waiting request(s) were removed without an answer.',
        'Desconectado de {name}; sus {count} solicitud(es) en espera se quitaron sin respuesta.',
      ],
      'wc.connectionGone.removedActedOn': [
        'Disconnected from {name}; its {count} waiting request(s) were removed. The wallet was carrying out your answer to one of them. If you approved a transaction, it may still be sent: check Activity.',
        'Desconectado de {name}; sus {count} solicitud(es) en espera se quitaron. La billetera estaba llevando a cabo tu respuesta a una de ellas. Si aprobaste una transacción, puede que aún se envíe: revisa Actividad.',
      ],
      'wc.connectionGone.notSigned': [
        'This connection was ended, so the request was not signed.',
        'Esta conexión se terminó, así que la solicitud no se firmó.',
      ],
      'wc.connectionGone.unreadable': [
        'The list of connections could not be read, so the wallet cannot show that this connection still exists. The request was not signed.',
        'No se pudo leer la lista de conexiones, así que la billetera no puede mostrar que esta conexión sigue existiendo. La solicitud no se firmó.',
      ],
    };
    check('slice 36-44: the English sentences and their Spanish drafts, with the same placeholders',
      P36_44_NEW.every((id) => en[id] === WANT[id][0] && es[id] === WANT[id][1] && ph(en[id]) === ph(es[id])));
    check('slice 36-44: one delimited block right after the last WalletConnect block of each table; each id is used by wallet/wc-controller.ts',
      block(enSrc) && block(esSrc) &&
        controllerSrc.includes("t('wc.connectionGone.removed', { name, count: dropped })") && controllerSrc.includes("t('wc.connectionGone.removedActedOn', { name, count: dropped })") &&
        controllerSrc.includes("t('wc.connectionGone.notSigned')") && controllerSrc.includes("t('wc.connectionGone.unreadable')"));
    check('slice 36-44 (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.connectionGone.notSigned':", "  'wc.connectionGone.notSignedX':")) && !block(esSrc.replace("  'wc.connectionGone.removed':", "  'wc.connectionGone.removedX':")));
  }
  // The titles of the device prompts outside the key vault's file: the English of each is the text the prompt showed
  // before (in both languages), the Spanish an unreviewed draft of its own; one delimited block at the end of each table.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf("// ---- BEGIN the titles of the device prompts outside the key vault's file:");
      const e = src.lastIndexOf('// ---- END the titles of the device prompts ----');
      return b > 0 && e > b && DEVICE_PROMPTS_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const WANT = {
      'prompt.proof.sign': ['Sign an ownership proof', 'Firmar una prueba de propiedad'],
      'prompt.customNetwork.remove': ['Remove the network and its spending limits', 'Eliminar la red y sus límites de gasto'],
      'prompt.recovery.sendApprovals': ['Approve sending the guardians’ approvals', 'Aprobar el envío de las aprobaciones de los guardianes'],
      'prompt.recovery.approveAsGuardian': ['Approve this recovery as a guardian', 'Aprobar esta recuperación como guardián'],
      'prompt.recovery.submitAsGuardian': ['Approve submitting this recovery as a guardian', 'Aprobar el envío de esta recuperación como guardián'],
      'prompt.passkey.add': ['Approve adding this passkey to your smart account', 'Aprobar que se añada esta llave de acceso a tu cuenta inteligente'],
      'prompt.passkey.remove': ['Approve removing the passkey from your smart account', 'Aprobar que se quite la llave de acceso de tu cuenta inteligente'],
      'prompt.owner.change': ['Approve changing the owner key', 'Aprobar el cambio de la clave de propietario'],
      'prompt.phrase.reveal': ['Reveal recovery phrase', 'Mostrar la frase de recuperación'],
      'prompt.upgrade.upgrade': ['Approve upgrading this account', 'Aprobar la mejora de esta cuenta'],
      'prompt.upgrade.undo': ['Approve undoing the upgrade', 'Aprobar que se deshaga la mejora'],
      'prompt.sessions.grant': ['Approve granting this session', 'Aprobar la concesión de esta sesión'],
      'prompt.recurring.approve': ['Approve this recurring payment', 'Aprobar este pago recurrente'],
      'prompt.subscription.approve': ['Approve this subscription', 'Aprobar esta suscripción'],
      'prompt.dca.approve': ['Approve this recurring swap', 'Aprobar este intercambio recurrente'],
      'prompt.subscription.showKey': ['Show the subscription key for the merchant', 'Mostrar la clave de suscripción para el comercio'],
      'prompt.sessions.test': ['Approve a session-key test operation', 'Aprobar una operación de prueba con la clave de sesión'],
      'prompt.spending.over': ['Send over your spending limit', 'Enviar por encima de tu límite de gasto'],
      'prompt.spending.loosen': ['Loosen your spending limit', 'Hacer menos estricto tu límite de gasto'],
      'prompt.spending.remove': ['Remove your spending limit', 'Eliminar tu límite de gasto'],
      'prompt.spending.reset': ['Reset your spending limits', 'Restablecer tus límites de gasto'],
      'prompt.guardians.install': ['Approve installing guardians', 'Aprobar la instalación de guardianes'],
      'prompt.guardians.change': ['Approve changing the guardians', 'Aprobar el cambio de los guardianes'],
      'prompt.guardians.remove': ['Approve removing the guardians', 'Aprobar que se quiten los guardianes'],
      'prompt.guardians.veto': ['Approve vetoing this recovery', 'Aprobar el veto a esta recuperación'],
      'prompt.heirs.add': ['Approve adding heirs', 'Aprobar que se añadan herederos'],
      'prompt.heirs.remove': ['Approve removing the heirs', 'Aprobar que se quiten los herederos'],
      'prompt.heirs.veto': ['Approve vetoing this takeover', 'Aprobar el veto a esta toma de control'],
      'prompt.approvals.revokeAllowance': ['Approve revoking the {symbol} allowance', 'Aprobar la revocación de la autorización de {symbol}'],
      'prompt.approvals.revokeOperator': ['Approve revoking the operator approval on {collection}', 'Aprobar la revocación de la aprobación de operador en {collection}'],
      'prompt.pending.speedUp': ['Approve speeding up the transaction', 'Aprobar acelerar la transacción'],
      'prompt.pending.cancel': ['Approve cancelling the transaction', 'Aprobar cancelar la transacción'],
      'prompt.revoke.subscription': ['Approve revoking this subscription', 'Aprobar la revocación de esta suscripción'],
      'prompt.revoke.recurring': ['Approve revoking this recurring payment', 'Aprobar la revocación de este pago recurrente'],
      'prompt.revoke.dca': ['Approve revoking this recurring swap', 'Aprobar la revocación de este intercambio recurrente'],
      'prompt.revoke.session': ['Approve revoking this session', 'Aprobar la revocación de esta sesión'],
      'prompt.send.amount': ['Approve sending {amount} {symbol}', 'Aprobar el envío de {amount} {symbol}'],
      'prompt.send.fromSmart': ['Approve sending {amount} from your smart account', 'Aprobar el envío de {amount} desde tu cuenta inteligente'],
      'prompt.send.fromUpgraded': ['Approve sending {amount} from your upgraded account', 'Aprobar el envío de {amount} desde tu cuenta mejorada'],
      'prompt.send.fromRecovered': ['Approve sending {amount} from your recovered smart account', 'Aprobar el envío de {amount} desde tu cuenta inteligente recuperada'],
      'prompt.send.nft': ['Approve sending {item}', 'Aprobar el envío de {item}'],
      'prompt.send.nftCount': ['Approve sending {count} × {item}', 'Aprobar el envío de {count} × {item}'],
      'prompt.send.nftToken': ['token {tokenId} of {contract}', 'token {tokenId} de {contract}'],
      'prompt.swap.approve': ['Approve {amount} {symbol} for the swap contract', 'Aprobar {amount} {symbol} para el contrato de intercambio'],
      'prompt.swap.swap': ['Swap {amount} {sell} for {buy}', 'Intercambiar {amount} {sell} por {buy}'],
      'prompt.swap.swapSmart': ['Swap {amount} {sell} for {buy} from your smart account', 'Intercambiar {amount} {sell} por {buy} desde tu cuenta inteligente'],
      'prompt.staking.approve': ['Approve exactly {amount} {symbol} for {contract}', 'Aprobar exactamente {amount} {symbol} para {contract}'],
      'prompt.staking.fromSmart': ['{action} from your smart account', '{action} desde tu cuenta inteligente'],
      'prompt.lend.fromSmart': ['{action} from your smart account', '{action} desde tu cuenta inteligente'],
      'prompt.bridge.approve': ['Approve exactly {amount} {asset} for Circle’s TokenMessengerV2', 'Aprobar exactamente {amount} {asset} para el TokenMessengerV2 de Circle'],
      'prompt.bridge.send': ['Bridge {amount} {asset} to {destination} through {provider}', 'Transferir por el puente {amount} {asset} a {destination} a través de {provider}'],
      'prompt.bridge.sendSmart': ['Bridge {amount} {asset} to {destination} through {provider} from your smart account', 'Transferir por el puente {amount} {asset} a {destination} a través de {provider} desde tu cuenta inteligente'],
      'prompt.bridge.mint': ['Mint the bridged USDC on {destination}', 'Acuñar los USDC transferidos en {destination}'],
      'prompt.bridge.retry': ['Deliver bridged test ETH waiting in Stargate’s pool on {destination}', 'Entregar los test ETH transferidos que esperan en el pool de Stargate en {destination}'],
      'prompt.wc.connect': ['Connect to {name}', 'Conectar con {name}'],
      'prompt.wc.transaction': ['Approve transaction for {dapp}', 'Aprobar la transacción para {dapp}'],
      'prompt.wc.batch': ['Approve batch for {dapp}', 'Aprobar el lote para {dapp}'],
      'prompt.wc.session': ['Grant a session to {dapp}', 'Conceder una sesión a {dapp}'],
      'prompt.wc.sign': ['Sign for {dapp}', 'Firmar para {dapp}'],
      'prompt.multisig.submit': ['Approve submitting this multisig operation ({weight} of weight {threshold})', 'Aprobar el envío de esta operación multifirma ({weight} de peso {threshold})'],
      'prompt.multisig.cosign': ['Approve this multisig operation as a co-signer', 'Aprobar esta operación multifirma como cofirmante'],
      'prompt.lock.unlock': ['Unlock Shiba Wallet', 'Desbloquear Shiba Wallet'],
      'prompt.appLock.backup': ['Confirm your recovery phrase backup', 'Confirmar la copia de seguridad de tu frase de recuperación'],
      'prompt.appLock.passphraseCheck': ['Check the new passphrase against your recovery phrase', 'Comprobar la nueva contraseña frente a tu frase de recuperación'],
      'prompt.wallet.loadAccounts': ['Unlock Shiba Wallet to show your accounts', 'Desbloquear Shiba Wallet para mostrar tus cuentas'],
      'prompt.wallet.newAccount': ['Unlock your recovery phrase to create the account', 'Desbloquear tu frase de recuperación para crear la cuenta'],
      'prompt.wallet.checkImport': ['Unlock your recovery phrase to check the key is not already in the wallet', 'Desbloquear tu frase de recuperación para comprobar que la clave no está ya en la billetera'],
      'prompt.signet.derive': ['Work out your Bitcoin signet addresses', 'Calcular tus direcciones de Bitcoin signet'],
    };
    const textsOk = (enT, esT) => DEVICE_PROMPTS_NEW.length === 68 && Object.keys(WANT).join() === DEVICE_PROMPTS_NEW.join() &&
      DEVICE_PROMPTS_NEW.every((id) => enT[id] === WANT[id][0] && esT[id] === WANT[id][1] && esT[id] !== enT[id] && ph(enT[id]) === ph(esT[id]));
    check('device prompts: the 68 titles, each with the English its prompt showed before and a Spanish draft of its own with the same placeholders',
      textsOk(en, es));
    check('device prompts: one delimited block at the end of each table, holding every id', block(enSrc) && block(esSrc));
    check('device prompts (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'prompt.lock.unlock':", "  'prompt.lock.unlockX':")) && !block(esSrc.replace("  'prompt.send.amount':", "  'prompt.send.amountX':")));
    check('device prompts (mutant): an English title one character off, or a Spanish draft that is the English, is refused',
      !textsOk({ ...en, 'prompt.swap.swap': 'Swap {amount} {sell} to {buy}' }, es) && !textsOk(en, { ...es, 'prompt.phrase.reveal': en['prompt.phrase.reveal'] }));
  }
  // The titles of the key vault's own device prompts: the English of each is, byte for byte, the sentence its table in
  // wallet/storage.ts held before, the Spanish an unreviewed draft of its own; one delimited block after the block of the
  // other device prompts.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf("// ---- BEGIN the titles of the key vault's own device prompts");
      const e = src.lastIndexOf("// ---- END the titles of the key vault's own device prompts ----");
      return b > 0 && e > b && src.lastIndexOf('// ---- END the titles of the device prompts ----') < b &&
        VAULT_PROMPTS_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const WANT = {
      'prompt.vault.protectWrite': ['Protect your recovery phrase with biometrics', 'Proteger tu frase de recuperación con biometría'],
      'prompt.vault.protectCheckNewWallet': ['Confirm your protected recovery phrase', 'Confirmar tu frase de recuperación protegida'],
      'prompt.vault.signFallback': ['Approve signing with your recovery phrase', 'Aprobar la firma con tu frase de recuperación'],
      'prompt.vault.sessionKeyWrite': ['Protect the new session key with biometrics', 'Proteger la nueva clave de sesión con biometría'],
      'prompt.vault.sessionKeyRead': ['Use the session key', 'Usar la clave de sesión'],
      'prompt.vault.checkExisting': ['Check the wallet already stored on this phone', 'Comprobar la billetera ya guardada en este teléfono'],
      'prompt.vault.importedKeyWrite': ['Protect the imported private key with biometrics', 'Proteger la clave privada importada con biometría'],
      'prompt.vault.importedKeyCheck': ['Confirm the protected imported private key', 'Confirmar la clave privada importada protegida'],
      'prompt.vault.importedKeySign': ['Approve signing with the imported private key', 'Aprobar la firma con la clave privada importada'],
      'prompt.vault.importedKeyReveal': ['Reveal the imported private key', 'Mostrar la clave privada importada'],
      'prompt.vault.importedKeyRemove': ['Approve deleting the imported private key', 'Aprobar que se elimine la clave privada importada'],
      'prompt.recordsBackup.export': ['Approve making an encrypted backup of your records', 'Aprobar la creación de una copia de seguridad cifrada de tus registros'],
      'prompt.recordsBackup.import': ['Approve opening an encrypted backup of your records', 'Aprobar la apertura de una copia de seguridad cifrada de tus registros'],
    };
    const textsOk = (enT, esT) => VAULT_PROMPTS_NEW.length === 13 && Object.keys(WANT).join() === VAULT_PROMPTS_NEW.join() &&
      VAULT_PROMPTS_NEW.every((id) => enT[id] === WANT[id][0] && esT[id] === WANT[id][1] && esT[id] !== enT[id] && !/[{}]/.test(enT[id] + esT[id]));
    check("the key vault's prompts: the 13 titles, each with the English its table held before and a Spanish draft of its own, no placeholder",
      textsOk(en, es));
    check("the key vault's prompts: one delimited block after the other device prompts' block in each table, holding every id", block(enSrc) && block(esSrc));
    check("the key vault's prompts (mutant): an id taken out of the block is refused",
      !block(enSrc.replace("  'prompt.vault.sessionKeyRead':", "  'prompt.vault.sessionKeyReadX':")) && !block(esSrc.replace("  'prompt.recordsBackup.import':", "  'prompt.recordsBackup.importX':")));
    check("the key vault's prompts (mutant): an English title one character off, or a Spanish draft that is the English, is refused",
      !textsOk({ ...en, 'prompt.vault.signFallback': 'Approve signing with your recovery phrase.' }, es) && !textsOk(en, { ...es, 'prompt.vault.sessionKeyRead': en['prompt.vault.sessionKeyRead'] }));
  }
  // The Settings index: each new entry has a Spanish draft of its own with the same placeholders, and the index screen
  // asks for each one by its id.
  {
    const indexSrc = readFileSync(join(APP, 'src/screens/SettingsScreen.tsx'), 'utf8');
    const ph = (x) => (x.match(/\{[A-Za-z]+\}/g) ?? []).sort().join(',');
    const textsOk = (enT, esT) => SETTINGS_INDEX_NEW.length === 13 &&
      SETTINGS_INDEX_NEW.every((id) => typeof enT[id] === 'string' && typeof esT[id] === 'string' && esT[id] !== enT[id] && ph(enT[id]) === ph(esT[id]));
    const usedOk = (src) => SETTINGS_INDEX_NEW.every((id) => src.includes(`'${id}'`));
    check('the Settings index: the 13 new entries, each with a Spanish draft of its own keeping the placeholders, each asked for by SettingsScreen.tsx',
      textsOk(en, es) && usedOk(indexSrc));
    check('the Settings index (mutant): a Spanish draft that lost its placeholder, a Spanish draft that is the English, or an entry the screen no longer asks for, is refused',
      !textsOk(en, { ...es, 'settings.index.lock.auto': 'Bloqueo automático' }) && !textsOk(en, { ...es, 'settings.group.networks': en['settings.group.networks'] }) &&
        !usedOk(indexSrc.replace("'settings.index.prices.swapsOff'", "'settings.index.prices.swapsOffX'")));
  }
  // The summary sentences of the one confirm layout and the phrases for the paying account: each English and Spanish
  // text exactly as the reviewers wrote it, the Spanish a draft of its own with the same placeholders, all in one
  // delimited block right after the block of the confirm layout's pieces.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN the summary sentences of the one confirm layout');
      const e = src.lastIndexOf('// ---- END the summary sentences of the one confirm layout ----');
      return b > 0 && e > b && src.lastIndexOf('// ---- END the pieces of the one confirm layout ----') < b &&
        CONFIRM_LAYOUT_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const holes = (text) => (text.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join();
    const textsOk = (enT, esT) => CONFIRM_LAYOUT_NEW.every((id) => enT[id] === CONFIRM_LAYOUT_WORDS[id][0] && esT[id] === CONFIRM_LAYOUT_WORDS[id][1] &&
      esT[id] !== enT[id] && holes(esT[id]) === holes(enT[id]));
    check(`the confirm layout's words: the ${CONFIRM_LAYOUT_NEW.length} summary sentences and paying-account phrases, each English and Spanish as written, with the same placeholders`,
      textsOk(en, es), CONFIRM_LAYOUT_NEW.filter((id) => en[id] !== CONFIRM_LAYOUT_WORDS[id][0] || es[id] !== CONFIRM_LAYOUT_WORDS[id][1]).join(', '));
    check("the confirm layout's words: one delimited block after the block of the confirm layout's pieces in each table, holding every id", block(enSrc) && block(esSrc));
    check("the confirm layout's words (mutant): an id taken out of the block is refused",
      !block(enSrc.replace("  'confirm.source.smart':", "  'confirm.source.smartX':")) && !block(esSrc.replace("  'confirm.summary.lend.supply':", "  'confirm.summary.lend.supplyX':")));
    check("the confirm layout's words (mutant): a sentence reworded, a Spanish draft that is the English, or a placeholder dropped from the Spanish is refused",
      !textsOk({ ...en, 'confirm.summary.lend.withdraw': 'You take {amount} out of Aave on {network}, to {source}.' }, es) &&
        !textsOk(en, { ...es, 'confirm.source.recovered': en['confirm.source.recovered'] }) &&
        !textsOk(en, { ...es, 'confirm.summary.lend.supply': 'Depositas {amount} en Aave en {network}.' }));
  }
  // The sentence of a change to the account list refused because the stored record cannot be read by this version of
  // the app, in its own delimited block at the end of each table, with its Spanish draft, used by wallet/accounts.ts.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const accountsSrc = readFileSync(join(APP, 'src/wallet/accounts.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN the account list that this version of the app cannot read:');
      const e = src.lastIndexOf('// ---- END the account list that this version of the app cannot read ----');
      return b > 0 && e > b && ACCOUNTS_UNREADABLE_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('the unreadable account list: the English sentence and its Spanish draft',
      en['accounts.listUnreadable'] === 'The account list saved on this phone cannot be read by this version of the app, so it was left as it is and nothing was changed. Settings → Accounts and backup says what can be done.' &&
        es['accounts.listUnreadable'] === 'Esta versión de la app no puede leer la lista de cuentas guardada en este teléfono, así que se dejó como estaba y no se cambió nada. Ajustes → Cuentas y copia de seguridad explica qué se puede hacer.');
    check('the unreadable account list: the sentence of a reset refused because storage could not be read, and its Spanish draft',
      en['accounts.storageReadFailed'] === 'The saved account list could not be read from the storage of this phone just now, so it was not reset and nothing was changed. Try again, or close the app and open it again.' &&
        es['accounts.storageReadFailed'] === 'No se pudo leer ahora mismo la lista de cuentas guardada en el almacenamiento de este teléfono, así que no se restableció y no se cambió nada. Inténtalo de nuevo, o cierra la app y vuelve a abrirla.');
    check('the unreadable account list: one delimited block at the end of each table; the id is used by wallet/accounts.ts',
      block(enSrc) && block(esSrc) && accountsSrc.includes("t('accounts.listUnreadable')") && accountsSrc.includes("t('accounts.storageReadFailed')"));
    check('the unreadable account list (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'accounts.listUnreadable':", "  'accounts.listUnreadableX':")) && !block(esSrc.replace("  'accounts.listUnreadable':", "  'accounts.listUnreadableX':")) &&
        !block(enSrc.replace("  'accounts.storageReadFailed':", "  'accounts.storageReadFailedX':")) && !block(esSrc.replace("  'accounts.storageReadFailed':", "  'accounts.storageReadFailedX':")));
  }
  // The way out of an account list that cannot be read (Settings → Accounts): the warning, the reset button, its
  // confirmation and its outcomes, each in English with its Spanish draft, in their own delimited block at the end of
  // each table, and each used by components/AccountsSection.tsx.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sectionSrc = readFileSync(join(APP, 'src/components/AccountsSection.tsx'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN the way out of an account list that this version of the app cannot read:');
      const e = src.lastIndexOf('// ---- END the way out of an account list that this version of the app cannot read ----');
      return b > 0 && e > b && ACCOUNTS_RESET_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const WANT = {
      'accounts.unreadable.notice': [
        'The saved account list could not be read. It is damaged, or a newer version of the app saved it. The list below shows your first account and what the app could rebuild: imported keys and multisigs. Nothing is written over the saved list until you reset it. If a newer version of the app saved it, updating the app is the other way out.',
        'No se pudo leer la lista de cuentas guardada. Está dañada o la guardó una versión más reciente de la app. La lista de abajo muestra tu primera cuenta y lo que la app pudo reconstruir: las claves importadas y las cuentas multifirma. No se escribe nada sobre la lista guardada hasta que la restablezcas. Si la guardó una versión más reciente de la app, actualizar la app es la otra salida.',
      ],
      'accounts.unreadable.resetEffect': [
        'A reset loses the names you gave accounts, which accounts were hidden, your watch-only accounts and the further accounts you added from your recovery phrase. Those can be added again with Add account and come back with the same addresses. A reset deletes no key: your recovery phrase, imported keys and multisigs stay, and no funds move.',
        'Al restablecerla se pierden los nombres que diste a las cuentas, qué cuentas estaban ocultas, tus cuentas de solo lectura y las demás cuentas que añadiste desde tu frase de recuperación. Esas se pueden volver a añadir con Añadir una cuenta y vuelven con las mismas direcciones. No se elimina ninguna clave: tu frase de recuperación, las claves importadas y las cuentas multifirma se conservan, y no se mueve ningún fondo.',
      ],
      'accounts.reset.button': ['Reset account list', 'Restablecer la lista de cuentas'],
      'accounts.reset.title': ['Reset the account list?', '¿Restablecer la lista de cuentas?'],
      'accounts.reset.body': ['{effect} This cannot be undone.', '{effect} No se puede deshacer.'],
      'accounts.reset.done.title': ['Account list reset', 'Lista de cuentas restablecida'],
      'accounts.reset.done.body': [
        'The account list starts again from your first account, with your imported keys and multisigs. Add further accounts from your recovery phrase with Add account: they come back with the same addresses.',
        'La lista de cuentas vuelve a empezar desde tu primera cuenta, con tus claves importadas y tus cuentas multifirma. Añade las demás cuentas de tu frase de recuperación con Añadir una cuenta: vuelven con las mismas direcciones.',
      ],
      'accounts.reset.notNeeded': ['The saved account list can be read now, so it was not reset.', 'La lista de cuentas guardada ya se puede leer, así que no se restableció.'],
      'accounts.error.reset': ['Could not reset account list', 'No se pudo restablecer la lista de cuentas'],
    };
    const wrongIn = (enT, esT) => ACCOUNTS_RESET_NEW.filter((id) => !WANT[id] || enT[id] !== WANT[id][0] || esT[id] !== WANT[id][1]);
    const wrong = wrongIn(en, es);
    check(`the reset of an unreadable account list: all ${ACCOUNTS_RESET_NEW.length} sentences exist, English and Spanish exact`,
      wrong.length === 0 && Object.keys(WANT).length === ACCOUNTS_RESET_NEW.length, wrong.join(', '));
    // The English texts a Button title and a `run` title are looked up by (localize), the rest by id.
    const used = {
      'accounts.unreadable.notice': "t('accounts.unreadable.notice')",
      'accounts.unreadable.resetEffect': "t('accounts.unreadable.resetEffect')",
      'accounts.reset.button': 'title="Reset account list"',
      'accounts.reset.title': "t('accounts.reset.title')",
      'accounts.reset.body': "t('accounts.reset.body', { effect: t('accounts.unreadable.resetEffect') })",
      'accounts.reset.done.title': "t('accounts.reset.done.title')",
      'accounts.reset.done.body': "t('accounts.reset.done.body')",
      'accounts.reset.notNeeded': "t('accounts.reset.notNeeded')",
      'accounts.error.reset': "run('Could not reset account list',",
    };
    const unused = ACCOUNTS_RESET_NEW.filter((id) => !sectionSrc.includes(used[id]));
    check('the reset of an unreadable account list: one delimited block at the end of each table; each id is used by components/AccountsSection.tsx',
      block(enSrc) && block(esSrc) && unused.length === 0, unused.join(', '));
    check('the reset of an unreadable account list (mutants): an id taken out of the block is refused; a Spanish entry left in English, or missing, is caught',
      !block(enSrc.replace("  'accounts.reset.button':", "  'accounts.reset.buttonX':")) && !block(esSrc.replace("  'accounts.error.reset':", "  'accounts.error.resetX':")) &&
        ACCOUNTS_RESET_NEW.every((id) => wrongIn(en, { ...es, [id]: en[id] }).join() === id && wrongIn(en, { ...es, [id]: undefined }).join() === id));
  }
  // The entries of removable modules: each has a Spanish draft (not the English text) with the same placeholders.
  {
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check(`removable modules: each of their ${REMOVABLE_MODULE_NEW.length} entries has a Spanish draft with the same placeholders`,
      REMOVABLE_MODULE_NEW.every((id) => typeof en[id] === 'string' && typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
  }
  // Phase 26 item 4: the three account-removal lines about the pending list, English and Spanish exact, the placeholders
  // matching, and each one used by wallet/pending-transactions.ts.
  {
    const WANT_EN = {
      'accounts.remove.pendingForgotten': 'Its entries in the list of pending transactions on this phone are forgotten too, on every network, except where another account in this wallet has the same address.',
      'accounts.remove.pendingNotForgottenTitle': 'Pending list not updated',
      'accounts.remove.pendingNotForgotten': 'The account was removed, but its entries in the list of pending transactions on this phone could not be forgotten, so the risk overview may still list them. {reason}',
    };
    const WANT_ES = {
      'accounts.remove.pendingForgotten': 'Sus entradas en la lista de transacciones pendientes de este teléfono también se olvidan, en todas las redes, salvo donde otra cuenta de esta billetera tenga la misma dirección.',
      'accounts.remove.pendingNotForgottenTitle': 'Lista de pendientes sin actualizar',
      'accounts.remove.pendingNotForgotten': 'La cuenta se quitó, pero sus entradas en la lista de transacciones pendientes de este teléfono no se pudieron olvidar, así que el resumen de riesgos aún puede mostrarlas. {reason}',
    };
    const pendingSrc = readFileSync(join(APP, 'src/wallet/pending-transactions.ts'), 'utf8');
    const holes = (v) => (v.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const forgetOk = (e, sp) => PENDING_FORGET_NEW.every((id) => e[id] === WANT_EN[id] && sp[id] === WANT_ES[id] && holes(e[id]) === holes(sp[id]));
    check('phase 26 item 4: the three pending-list removal lines, English and Spanish exact, the placeholders matching, each used by pending-transactions.ts',
      forgetOk(en, es) && PENDING_FORGET_NEW.every((id) => pendingSrc.includes(`t('${id}'`)));
    check('…mutant caught: a Spanish removal line missing', !forgetOk(en, { ...es, 'accounts.remove.pendingForgotten': undefined }));
    check('…mutant caught: the English removal sentence changed by one character',
      !forgetOk({ ...en, 'accounts.remove.pendingForgotten': en['accounts.remove.pendingForgotten'].replace('every network', 'any network') }, es));
  }
  // Phase 25 item 3: the four gains-report lines, English and Spanish exact, no placeholders, and each one used by the panel.
  {
    const WANT_EN = {
      'pnl.export': 'Export gains report (.csv)',
      'pnl.export.note': 'Exports these figures as a .csv file through the share sheet: every counted purchase and sale with the price used, the totals, and every gap and assumption as a row of text. The file contains the account’s address, exact amounts and US dollar figures in clear text, even while Hide amounts is on. The figures are estimates for your information, not tax or accounting records. The temporary copy on this phone is deleted a minute after the share sheet closes.',
      'pnl.export.dialog': 'Save the gains report',
      'pnl.export.unavailable': 'Sharing files is not available on this device, so the gains report could not be exported.',
    };
    const WANT_ES = {
      'pnl.export': 'Exportar el informe de ganancias (.csv)',
      'pnl.export.note': 'Exporta estas cifras como un archivo .csv mediante el menú de compartir: cada compra y venta contada con el precio usado, los totales, y cada laguna y suposición como una fila de texto. El archivo contiene la dirección de la cuenta, los importes exactos y las cifras en dólares estadounidenses en texto legible, aunque Ocultar importes esté activado. Las cifras son estimaciones para tu información, no registros fiscales ni contables. La copia temporal en este teléfono se borra un minuto después de cerrarse el menú de compartir.',
      'pnl.export.dialog': 'Guardar el informe de ganancias',
      'pnl.export.unavailable': 'Compartir archivos no está disponible en este dispositivo, así que no se pudo exportar el informe de ganancias.',
    };
    const panelSrc = readFileSync(join(APP, 'src/screens/PortfolioViews.tsx'), 'utf8');
    const gainsOk = (e, sp) => GAINS_NEW.every((id) => e[id] === WANT_EN[id] && sp[id] === WANT_ES[id] && !/[{}]/.test(e[id]) && !/[{}]/.test(sp[id]));
    check('phase 25 item 3: the four gains-report lines, English and Spanish exact, with no placeholders',
      gainsOk(en, es) && GAINS_NEW.every((id) => panelSrc.includes(`t('${id}')`)));
    check('…mutant caught: a Spanish gains line missing', !gainsOk(en, { ...es, 'pnl.export.dialog': undefined }));
    check('…mutant caught: the English note changed by one character', !gainsOk({ ...en, 'pnl.export.note': en['pnl.export.note'].replace('Hide amounts', 'Hide amount') }, es));
  }
  // Phase 25 (pass p25-emu1): the ten ENS name-token lines, English and Spanish exact, the placeholders matching, and each one used
  // by wallet/nfts.ts or wallet/send-nft.ts.
  {
    const WANT_EN = {
      "nft.ens.collection": "ENS names (ENSv2 .eth registry)",
      "nft.ens.is": "This token is the ENS name {name} on {network}.",
      "nft.ens.isUnchecked": "This token is an ENS .eth name on {network}. Its name is not shown here: the name the indexer gave could not be checked against the token id.",
      "nft.ens.handover": "Sending it hands the name to the recipient: they get every right this account holds over it (to change its resolver and its subregistry, to give those rights to others, and to transfer it again), and this account keeps none of them.",
      "nft.ens.resolver": "The transfer does not change the name’s resolver or its records: the name keeps pointing where its resolver says (for a name registered in this wallet, at this account, through this account’s own resolver) until the recipient sets another resolver, and until then whoever controls that resolver can still change where the name points. Until then the Home screen and the Wallet handle screen may also keep showing it as this account’s ENS name.",
      "nft.ens.expiry": "The registry reports that the name expires on {date}. The transfer does not change that, and anyone can renew a .eth name by paying ENS’s registrar.",
      "nft.ens.expired": "The registry reports that this name expired on {date}. An expired name cannot be transferred, so this send would fail.",
      "nft.ens.stale": "The registry reports that this token no longer stands for the name (ENSv2 gives a name a new token when its rights change or it is registered again), so this send would fail.",
      "nft.ens.reading": "Reading the name’s expiry from the registry…",
      "nft.ens.unread": "The name’s expiry could not be read from the registry just now.",
    };
    const WANT_ES = {
      "nft.ens.collection": "Nombres ENS (registro .eth de ENSv2)",
      "nft.ens.is": "Este token es el nombre ENS {name} en {network}.",
      "nft.ens.isUnchecked": "Este token es un nombre .eth de ENS en {network}. Su nombre no se muestra aquí: el nombre que dio el indexador no se pudo comprobar con el ID del token.",
      "nft.ens.handover": "Enviarlo entrega el nombre al destinatario: recibe todos los derechos que esta cuenta tiene sobre él (cambiar su resolutor y su subregistro, dar esos derechos a otros y volver a transferirlo), y esta cuenta no conserva ninguno.",
      "nft.ens.resolver": "La transferencia no cambia el resolutor del nombre ni sus registros: el nombre sigue apuntando a donde dice su resolutor (para un nombre registrado en esta billetera, a esta cuenta, mediante el resolutor propio de esta cuenta) hasta que el destinatario ponga otro resolutor, y hasta entonces quien controle ese resolutor puede seguir cambiando a dónde apunta el nombre. Hasta entonces, la pantalla de inicio y la pantalla del alias de billetera también pueden seguir mostrándolo como el nombre ENS de esta cuenta.",
      "nft.ens.expiry": "El registro indica que el nombre caduca el {date}. La transferencia no cambia eso, y cualquiera puede renovar un nombre .eth pagando al registrador de ENS.",
      "nft.ens.expired": "El registro indica que este nombre caducó el {date}. Un nombre caducado no se puede transferir, así que este envío fallaría.",
      "nft.ens.stale": "El registro indica que este token ya no representa el nombre (ENSv2 da un token nuevo a un nombre cuando cambian sus derechos o se vuelve a registrar), así que este envío fallaría.",
      "nft.ens.reading": "Leyendo la caducidad del nombre en el registro…",
      "nft.ens.unread": "No se pudo leer ahora la caducidad del nombre en el registro.",
    };
    const ph = (x) => (x.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join();
    const nftSrc = readFileSync(join(APP, 'src/wallet/nfts.ts'), 'utf8') + readFileSync(join(APP, 'src/wallet/send-nft.ts'), 'utf8');
    const ensOk = (e, sp) => NFT_ENS_NEW.every((id) => e[id] === WANT_EN[id] && sp[id] === WANT_ES[id] && ph(e[id]) === ph(sp[id]));
    check('pass p25-emu1: the ten ENS name-token lines, English and Spanish exact, placeholders matching, each used through t()',
      ensOk(en, es) && NFT_ENS_NEW.every((id) => nftSrc.includes(`t('${id}'`)));
    check('…mutant caught: a Spanish name-token line missing', !ensOk(en, { ...es, 'nft.ens.handover': undefined }));
    check('…mutant caught: a placeholder dropped from a Spanish line', !ensOk(en, { ...es, 'nft.ens.is': es['nft.ens.is'].replace('{name}', 'el nombre') }));
  }
  check('the transaction-notes line (exact): kept on this phone, never sent anywhere, deleted on a wipe, included in a records backup that the recovery phrase restores, not hidden by Hide amounts',
    en['activity.note.privacy'] === 'Notes are kept on this phone and are not sent anywhere. They are deleted when the wallet is wiped. A records backup (Settings → Accounts and backup → Records backup) includes them, and your recovery phrase restores them from it. Hide amounts does not hide them.');
  // Pass p22a: the shared watch-only notice no longer says the wallet cannot
  // send for the address (the off-line signer screen prepares sends for it,
  // and showed the notice right above saying so); the Spanish line follows.
  const watchOnlyOk = (e, sp) =>
    e['notice.watchOnly'] === 'Watch-only: this wallet can show this address but holds no key for it, so it cannot sign, swap or recover anything for it. A send on an Ethereum network can still be prepared with "Send with an off-line signer" and signed by an off-line signer that holds its key.' &&
      e['notice.watchOnly'].includes(`"${e['home.link.coldSign']}"`) && !/cannot send/.test(e['notice.watchOnly']) &&
      sp['notice.watchOnly'].includes(`«${sp['home.link.coldSign']}»`) && !/No puede enviar/i.test(sp['notice.watchOnly']);
  check('…the watch-only notice (exact): cannot sign, swap or recover; a send can be prepared with "Send with an off-line signer", in both languages, and never "cannot send"',
    watchOnlyOk(en, es));
  // The old wording a mutant puts back is the fixture's record of it (used as text only).
  check('…mutant caught (p22a): the old notice that said it cannot send',
    !watchOnlyOk({ ...en, 'notice.watchOnly': FIXTURE.changed['notice.watchOnly'].before }, es));
  // Phase 23 item 4: the bridge readiness reason says CCTP has been sent on
  // the test networks (it said "has not yet sent one"); pass p23-mint: both
  // by script and through the Bridge screen (a burn and its mint, from the
  // regular account). The LayerZero sentences are kept byte for byte; the
  // Spanish follows.
  const BRIDGE_REASON_0A5BC7F = 'A bridge provider’s contracts and verifiers hold your coins while they move: on the test networks each LayerZero route through Stargate is checked by a single verifier operated by LayerZero Labs, and Stargate’s test pools can be paused by a key whose private part is public. Circle’s USDC transfers rest on Circle’s own two attesters and on Circle’s power to pause them, refuse addresses and replace the contracts; this wallet has sent two Circle CCTP Standard Transfers on the test networks, by script (Base Sepolia to Arbitrum Sepolia, and Ethereum Sepolia to Base Sepolia). This wallet offers bridging only on test networks, and its bridge path has not been tested as a real build on real phones.';
  const LZ_CLAUSE = 'A bridge provider’s contracts and verifiers hold your coins while they move: on the test networks each LayerZero route through Stargate is checked by a single verifier operated by LayerZero Labs, and Stargate’s test pools can be paused by a key whose private part is public. ';
  const bridgeReasonOk = (e, sp) =>
    e['readiness.bridge.reason'].startsWith(LZ_CLAUSE) && BRIDGE_REASON_0A5BC7F.startsWith(LZ_CLAUSE) &&
      /has sent Circle CCTP Standard Transfers on the test networks both by script \(Base Sepolia to Arbitrum Sepolia, and Ethereum Sepolia to Base Sepolia\) and through its own Bridge screen \(Arbitrum Sepolia to Base Sepolia: the burn on 2026-10-26 and its mint on 2026-10-27, each sent from the regular account\)\./.test(e['readiness.bridge.reason']) &&
      !/has not yet sent one/.test(e['readiness.bridge.reason']) && !/has sent two Circle CCTP Standard Transfers on the test networks, by script/.test(e['readiness.bridge.reason']) &&
      /ha enviado transferencias estándar de Circle CCTP en las redes de prueba tanto mediante un script/.test(sp['readiness.bridge.reason']) && /desde su propia pantalla Puente/.test(sp['readiness.bridge.reason']);
  check('…the bridge readiness reason (phase 23 item 4, pass p23-mint): CCTP Standard Transfers sent by script and through the Bridge screen (the burn and its mint, from the regular account), the LayerZero sentences kept byte for byte, in both languages, never "has not yet sent one" nor "two … by script" alone',
    bridgeReasonOk(en, es));
  check('…mutant caught (phase 23 item 4): the old bridge reason',
    !bridgeReasonOk({ ...en, 'readiness.bridge.reason': FIXTURE.changed['readiness.bridge.reason'].before }, es));
  check('…mutant caught (pass p23-mint): the 0a5bc7f reason ("two … by script") restored',
    !bridgeReasonOk({ ...en, 'readiness.bridge.reason': BRIDGE_REASON_0A5BC7F }, es));
  // Pass p23-bridge-recheck: the CCTP time sentences give the spread of the
  // recorded attestation times (about 17 to 23 minutes so far) as measured,
  // not promised; the minutes are placeholders filled from the engine's record.
  const cctpTimesOk = (e, sp) =>
    e['bridge.cctp.mintStep'].startsWith('After Circle’s attestation (about {fromMinutes} to {toMinutes} minutes after the burn in the measured runs, not a promise) the USDC is minted on {destination}') &&
      CCTP_TIME_CHANGED.every((id) => /\{fromMinutes\} to \{toMinutes\} minutes after the burn in the measured runs/.test(e[id]) && /not a promise/.test(e[id]) && !/about 17 minutes/.test(e[id]) &&
        /unos \{fromMinutes\} a \{toMinutes\} minutos después de la quema/.test(sp[id]) && /sin garantía/.test(sp[id]));
  check('…the three CCTP time sentences (pass p23-bridge-recheck): "about {fromMinutes} to {toMinutes} minutes after the burn in the measured runs" with "not a promise", never "about 17 minutes", in both languages, filled as 17 and 23',
    cctpTimesOk(en, es) &&
      I.t('bridge.cctp.burnedBlock', { source: 'Base Sepolia', block: '51419841', fromMinutes: 17, toMinutes: 23 }) ===
        'Burned on Base Sepolia (block 51419841). Waiting for Circle’s attestation: it comes after the source chain’s hard finality, about 17 to 23 minutes after the burn in the measured runs (not a promise).');
  check('…mutant caught (pass p23-bridge-recheck): each old "about 17 minutes" sentence restored',
    CCTP_TIME_CHANGED.every((id) => !cctpTimesOk({ ...en, [id]: FIXTURE.changed[id].before }, es)));
}

// The Developer hint as SettingsScreen.tsx built it before it moved to
// custom-networks.ts (an IIFE over EVM_TEST_PROFILES with a listJoin helper),
// with its types removed and the profile table as a parameter; the fourth
// pass compares developerTestNetworkHint() with it.
function oldDeveloperHint(EVM_TEST_PROFILES) {
  function listJoin(items, conjunction) {
    return items.length > 1 ? `${items.slice(0, -1).join(', ')} ${conjunction} ${items[items.length - 1]}` : items.join('');
  }
  const nets = listJoin(EVM_TEST_PROFILES.map((p) => `${p.label} (chain id ${p.chainIdDecimal})`), 'or');
  const hosts = listJoin(
    EVM_TEST_PROFILES.map((p) => /^https:\/\/([^/]+)\//.exec(p.explorerTxBase)?.[1] ?? p.explorerTxBase),
    'or',
  );
  const kernel = EVM_TEST_PROFILES.filter((p) => p.kernelV33Verified).map((p) => p.label);
  const simple = EVM_TEST_PROFILES.filter((p) => p.aaPrefill !== null).map((p) => p.label);
  return (
    `Switches the app’s EVM chain to a test network — ${nets}, each paid in test ETH, or a test network you ` +
    'added under “Networks you added” below: balances, sends and WalletConnect run against the chosen ' +
    `network, as does the smart-account path on ${listJoin(kernel, 'and')} (the test networks where the ` +
    'Kernel v3.3 contracts were verified); an orange TESTNET banner ' +
    `replaces the mainnet warning, and explorer links go to ${hosts} (on a network you added, to the explorer ` +
    'you gave, if any). Each network keeps its own endpoint, ' +
    'indexer and Account Abstraction configuration — nothing is shared between mainnet and the test networks ' +
    'or between test networks, and choosing Off restores mainnet exactly as it was. The Account Abstraction ' +
    (simple.length > 0 ? `section pre-fills the verified SimpleAccountFactory on ${listJoin(simple, 'and')} and ` : 'section pre-fills ') +
    `the Kernel v3.3 factory on ${listJoin(kernel, 'and')}; the bundler URL still has to be pasted by you for ` +
    'each network, because bundler endpoints contain your own API key. Tracked ERC-20 tokens are kept per ' +
    'network too: each test network starts with the test tokens known for it (no value), and your mainnet ' +
    'token list is unchanged.'
  );
}
// Slice p29-K: the entries whose English a screen shows from an exported constant of a wallet module that is built
// by string concatenation (so its English stands at no single call site): [id, module under src, export name].
const P29K_CONSTANT_SOURCES = [
  ['subscriptions.handover.clipboard', 'wallet/subscriptions.ts', 'SUBSCRIPTION_KEY_CLIPBOARD_WARNING'],
];
// The size of slice p29-K's block: the ids recorded from c6e0446, and how many are literals, templates and composites.
const P29K_COUNT = 354;
const P29K_KINDS = '265,89,0';
const P29K_CONSTANTS = {};
for (const [id, mod, name] of P29K_CONSTANT_SOURCES) P29K_CONSTANTS[id] = (await import(`../src/${mod}`))[name];
// Slice p29-L: the same for the entries that slice added (an exported wallet constant built by concatenation).
const P29L_CONSTANT_SOURCES = [
  ['guardians.importedNotOffered', 'wallet/recovery.ts', 'OWNER_ROTATION_IMPORTED_NOT_OFFERED'],
  ['recovery.trust.anyKey', 'wallet/recovery.ts', 'GUARDIANS_TRUST_LINES.0'],
  ['recovery.trust.signMessages', 'wallet/recovery.ts', 'GUARDIANS_TRUST_LINES.1'],
  ['recovery.trust.choose', 'wallet/recovery.ts', 'GUARDIANS_TRUST_LINES.2'],
  ['wc.perm.erc7715Note', 'wallet/sessions.ts', 'ERC7715_LIMITATION_NOTE'],
];
// The size of slice p29-L's block: the ids recorded from 44c7e43, and how many are literals, templates and composites.
const P29L_COUNT = 721;
const P29L_KINDS = '557,164,0';
const P29L_CONSTANTS = {};
// A name of the form NAME.N is element N of an exported array of sentences (recovery.ts GUARDIANS_TRUST_LINES).
for (const [id, mod, name] of P29L_CONSTANT_SOURCES) {
  const [exported, index] = name.split('.');
  const value = (await import(`../src/${mod}`))[exported];
  P29L_CONSTANTS[id] = index === undefined ? value : value?.[Number(index)];
}

// Slice p29-M: the entries whose English a screen shows from what a config module hands on. The two sentences of a
// failed network read are no longer exported constants: describeNetworkFailure hands them on as its detail, in
// English, for a read that got no answer and for an answer with no readable text.
const P29M_EP = await import('../src/config/endpoint-probe.ts');
const P29M_CONSTANT_SOURCES = [
  ['network.failure.noAnswerSentence', 'config/endpoint-probe.ts', P29M_EP.describeNetworkFailure(new TypeError('Network request failed'), 'x').detail],
  ['network.failure.endpointErrorAnswer', 'config/endpoint-probe.ts', P29M_EP.describeNetworkFailure(new Error(''), 'x').detail],
];
const P29M_CONSTANTS = {};
for (const [id, , value] of P29M_CONSTANT_SOURCES) P29M_CONSTANTS[id] = value;

// Slice p29-N: the entries whose English a screen shows from an exported constant of a wallet, config or screen module
// (a name of the form NAME.N is element N of an exported array). A screen file cannot be imported under Node, so its
// constant is read from the source: the string literals of its `export const` joined as the source joins them.
const P29N_CONSTANT_SOURCES = [
  ['multisig.refusal.messageSigningOff', 'wallet/multisig.ts', 'MULTISIG_ERC1271_REFUSAL'],
  ['inherit.how.heirStartsClock', 'wallet/inheritance.ts', 'INHERITANCE_HOW_IT_WORKS.0'],
  ['inherit.how.approvalsUnannounced', 'wallet/inheritance.ts', 'INHERITANCE_HOW_IT_WORKS.1'],
  ['inherit.how.noProofOfLife', 'wallet/inheritance.ts', 'INHERITANCE_HOW_IT_WORKS.2'],
  ['inherit.how.oneGuardianSet', 'wallet/inheritance.ts', 'INHERITANCE_HOW_IT_WORKS.3'],
  ['passkey.gate.rpIdUnset', 'wallet/passkeys.ts', 'PASSKEY_GATE_NOTE_NO_RP_ID'],
  ['browser.residuals.cannotPrevent', 'screens/BrowserScreen.tsx', 'BROWSER_RESIDUALS'],
];
/** The value of `export const NAME = '…' + '…'` in a source file (string literals and `+` only), or undefined. */
function exportedStringFromSource(rel, name) {
  const sf = ts.createSourceFile(rel, read(`src/${rel}`), ts.ScriptTarget.Latest, true, rel.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const fold = (e) => {
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
    if (ts.isParenthesizedExpression(e)) return fold(e.expression);
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const a = fold(e.left);
      const b = fold(e.right);
      return a === undefined || b === undefined ? undefined : a + b;
    }
    return undefined;
  };
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st) || !st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return fold(d.initializer);
  }
  return undefined;
}
const P29N_CONSTANTS = {};
for (const [id, mod, name] of P29N_CONSTANT_SOURCES) {
  const [exported, index] = name.split('.');
  if (mod.startsWith('screens/') || mod.startsWith('components/')) {
    P29N_CONSTANTS[id] = exportedStringFromSource(mod, exported);
    continue;
  }
  const value = (await import(`../src/${mod}`))[exported];
  P29N_CONSTANTS[id] = index === undefined ? value : value?.[Number(index)];
}
{
  // Two texts held inside a module's data rather than in a constant of their own.
  const PKM = await import('../src/wallet/passkeys.ts');
  const unsupported = PKM.passkeyGate({ rpId: 'wallet.example.com', nativePresent: true, platformSupported: false });
  P29N_CONSTANTS['passkey.gate.deviceUnsupported'] = unsupported.ok ? undefined : unsupported.reason;
  const DEF = await import('../src/config/defaults.ts');
  P29N_CONSTANTS['settings.endpoint.dogecoinNoKeyless'] = DEF.DEFAULT_NETWORKS.find((n) => n.chainId === 'bip122:1a91e3dace36e2be3bf030a65679fe82')?.note;
}
// Slice p29-P: the entries whose English a screen shows from a value a wallet module (or the engine) exports, so its
// English stands at no call site of the screen that draws it: [id, the value]. The Bridge trust statements are the
// engine's own (packages/chains-evm, re-exported as BRIDGE_TRUST); a screen shows one through its entry only when it is
// exactly that text, so these equalities are what keeps the Spanish draft tied to the engine's words.
const P29P_LZ = P29P_ENGINE.LAYERZERO_OFT_TRUST;
const P29P_CCTP = P29P_ENGINE.CCTP_V2_TRUST;
const P29P_CONSTANT_SOURCES = [
  ['bridge.trust.layerzeroVerification', P29P_LZ?.verification],
  ['bridge.trust.layerzeroControl', P29P_LZ?.control],
  ['bridge.trust.layerzeroRefundRule', P29P_LZ?.refundRule],
  ['bridge.trust.cctpVerification', P29P_CCTP?.verification],
  ['bridge.trust.cctpControl', P29P_CCTP?.control],
  ['bridge.trust.cctpRefundRule', P29P_CCTP?.refundRule],
  ['staking.statement.lidoRisksIntro', STK.LIDO_RISK_STATEMENT?.intro],
  ['staking.statement.rocketFaqIntro', STK.ROCKET_POOL_RISK_STATEMENT?.intro],
  ['browser.site.uniswapDescription', P29P_BS.BROWSER_SITES.find((x) => x.origin === 'https://app.uniswap.org')?.description],
  ['browser.site.uniswapReason', P29P_BS.BROWSER_SITES.find((x) => x.origin === 'https://app.uniswap.org')?.reason],
  ['browser.site.ensDescription', P29P_BS.BROWSER_SITES.find((x) => x.origin === 'https://app.ens.dev')?.description],
  ['browser.site.ensReason', P29P_BS.BROWSER_SITES.find((x) => x.origin === 'https://app.ens.dev')?.reason],
  ['subscriptions.preset.twoMinutesTesting', subsMod.SUBSCRIPTION_PERIOD_PRESETS[0]?.label],
  ['subscriptions.preset.oneDay', subsMod.SUBSCRIPTION_PERIOD_PRESETS[2]?.label],
  ['subscriptions.preset.thirtyDays', subsMod.SUBSCRIPTION_PERIOD_PRESETS[4]?.label],
];
const P29P_CONSTANTS = Object.fromEntries(P29P_CONSTANT_SOURCES);
// The pinned constants of the wallet modules (the older suites read these).
// What wallet/broadcast-outcome.ts hands on, for the pairs below: a describer's result for an outcome made as the send
// paths make it, and the sentence of a description (its detail before the technical line).
const BCAST_HANDED_ON = {
  describe: (error) => bcast.describeBroadcastOutcome(error),
  unknown: (kind, recorded, reason) => ({ name: 'BroadcastOutcomeUnknownError', kind, hash: '0x01', chain: 'eip155:11155111', recorded, technical: 't', reason }),
  sentenceOf: (described) => described?.detail.split('\n\nTechnical detail: ')[0],
};
const CONSTANTS = {
  'inbox.title': inbox.INBOX_TITLE,
  // wallet/inbox.ts and wallet/notifications.ts keep no English constants for these: the entries are what the modules
  // hand on (the reminder notes a screen translates, the notifications posted and recorded), made in English.
  'inbox.scheduledNote': inbox.inboxScheduledNote('android'), 'inbox.scheduledNoteIos': inbox.inboxScheduledNote('ios'),
  'inbox.recurringDue.title': notif.recurringDueContent().title, 'inbox.recurringDue.body': notif.recurringDueContent().body,
  'inbox.swapDue.title': notif.recurringSwapDueContent().title, 'inbox.swapDue.body': notif.recurringSwapDueContent().body,
  'inbox.takeover.title': notif.takeoverContent().title, 'inbox.takeover.body': notif.takeoverContent().body,
  'inbox.kind.priceAlert': notif.priceAlertContent().title, 'inbox.priceAlert.body': notif.priceAlertContent().body,
  'settings.notifications': notif.NOTIFICATIONS_SECTION_TITLE,
  'settings.notifications.offWithPin': duress.notificationsOffWithLock('pin'),
  'settings.notifications.offWithPassphrase': duress.notificationsOffWithLock('phr'),
  'lock.hint.startedLocked': lock.lockScreenHint(true), 'lock.hint.background': lock.lockScreenHint(false),
  'lock.pin.prompt': duress.lockCopy('pin').lockScreenPrompt, 'lock.phr.prompt': duress.lockCopy('phr').lockScreenPrompt,
  'lock.pin.checking': duress.lockCopy('pin').checking, 'lock.phr.checking': duress.lockCopy('phr').checking,
  'readiness.duress-pin.reason': duress.DURESS_READINESS_REASON,
  'settings.section.privacy': sp.SCREEN_PROTECTION_TITLE,
  'settings.screenProtection.applying': sp.describeScreenProtectionStatus({ state: 'applying' }),
  'settings.screenProtection.on': sp.describeScreenProtectionStatus({ state: 'on' }),
  'settings.screenProtection.releasing': sp.describeScreenProtectionStatus({ state: 'releasing' }),
  'settings.screenProtection.off': sp.describeScreenProtectionStatus({ state: 'off' }),
  'notice.importedKey': ids.IMPORTED_KEY_NOT_BACKED_UP,
  'receive.smart.notDeployed': aa.smartAccountDeploymentNote(false), 'receive.smart.deployed': aa.SMART_ACCOUNT_DEPLOYED_NOTE,
  'receive.smart.label.recovered': aa.smartAccountAddressLabel({ recovered: true, accountType: 'kernel-v3.3' }),
  'receive.smart.label.kernel': aa.smartAccountAddressLabel({ accountType: 'kernel-v3.3' }),
  'receive.smart.label.simple': aa.smartAccountAddressLabel({ accountType: 'simple' }),
  'receive.smart.label': aa.smartAccountAddressLabel({ accountType: 'kernel-7702' }),
  'home.rebasing': REBASING_TOKEN_NOTE,
  'home.link.coldSign': COLD_SIGN_HOME_LINK.replace(/\s+↗$/, ''),
  'activity.direction.in': directionLabel('in'), 'inbox.kind.sent': directionLabel('out'), 'activity.direction.self': directionLabel('self'),
  'readiness.status.mainnetOk': R.READINESS_STATUS_LABEL['mainnet-ok'], 'readiness.status.testnetOnly': R.READINESS_STATUS_LABEL['testnet-only'],
  'readiness.status.blocked': R.READINESS_STATUS_LABEL.blocked,
  // Pass p22b: the cheap migrations whose English a wallet module exports.
  'settings.section.appPin': duress.LOCK_COPY.pin.sectionTitle,
  'send.recipient.placeholder.names': sendRecipientPlaceholder({ namesOffered: true, ethereum: true, symbol: 'ETH' }),
  'settings.autoLock.off': AUTO_LOCK_CHOICES[0].label, 'settings.autoLock.1min': AUTO_LOCK_CHOICES[1].label, 'settings.autoLock.5min': AUTO_LOCK_CHOICES[2].label,
  // Phase 23 item 8 (the second pass): the smart-account confirm's module
  // labels and notes, shown through the Row / WarningBox sinks or localize.
  'aa.kernelNote.alchemy': aa.kernelDeploymentNote('https://api.g.alchemy.com/v2/x'),
  'aa.kernelNote.neutral': aa.kernelDeploymentNote('https://rpc.zerodev.app/api/v3/x'), 'aa.kernelNote.noBundler': aa.kernelDeploymentNote(null),
  'aa.sender.multisig': aa.aaSenderLabel({ accountType: 'kernel-multisig' }), 'aa.sender.7702': aa.aaSenderLabel({ eip7702: { delegate: '0x' } }),
  'aa.sender.recovered': aa.aaSenderLabel({ recovered: true }), 'aa.sender.smart': aa.aaSenderLabel({}),
  'aa.accountType.kernel7702': aa.aaAccountTypeLabel('kernel-7702'), 'aa.accountType.multisig': aa.aaAccountTypeLabel('kernel-multisig'),
  'aa.accountType.kernel': aa.aaAccountTypeLabel('kernel-v3.3'), 'aa.accountType.simple': aa.aaAccountTypeLabel('simple'),
  // wallet/custom-networks.ts hands this refusal on in English (an error's message).
  'settings.custom.readOnly': cnets.customNetworksReadOnlyMessage(),
  'settings.passkey.risk': passkeys.PASSKEY_SELF_CALL_RISK,
  'settings.protect.message': ppc.protectConfirmMessage(null),
  'settings.wc.status.saved': wcm.wcProjectIdStatusLine({ projectId: 'x', source: 'saved' }),
  'settings.wc.status.builtIn': wcm.wcProjectIdStatusLine({ projectId: 'x', source: 'built-in' }),
  // The app lock's copy of both kinds (duress.ts LOCK_COPY and its constants) and the refusals (pin.ts).
  'settings.appLock.kind.pin': duress.APP_LOCK_KIND_CHOICES.pin, 'settings.appLock.kind.phr': duress.APP_LOCK_KIND_CHOICES.phr,
  'settings.duress.mustDiffer': duress.DURESS_MUST_DIFFER, 'settings.appLock.notCompleted': duress.PIN_ACTION_NOT_COMPLETED,
  'settings.appPin.what': duress.LOCK_COPY.pin.whatNote, 'settings.appPin.limits': duress.LOCK_COPY.pin.limitsNote, 'settings.appPin.costs': duress.LOCK_COPY.pin.costsNote,
  'settings.appPin.on': duress.LOCK_COPY.pin.onStatus, 'settings.appPin.change': duress.LOCK_COPY.pin.changeButton, 'settings.appPin.switch': duress.LOCK_COPY.pin.switchButton,
  'settings.duress.pin.title': duress.LOCK_COPY.pin.duressTitle, 'settings.duress.pin.explanation': duress.LOCK_COPY.pin.duressExplanation,
  'settings.duress.pin.claim': duress.LOCK_COPY.pin.duressHonestClaim, 'settings.duress.pin.backup': duress.LOCK_COPY.pin.duressBackupNote,
  'settings.duress.pin.needs': duress.LOCK_COPY.pin.duressNeeds, 'settings.duress.pin.set': duress.LOCK_COPY.pin.duressSetStatus,
  'settings.duress.pin.notSet': duress.LOCK_COPY.pin.duressNotSetStatus, 'settings.duress.pin.add': duress.LOCK_COPY.pin.addDuressButton,
  'settings.duress.pin.change': duress.LOCK_COPY.pin.changeDuressButton, 'settings.duress.pin.remove': duress.LOCK_COPY.pin.removeDuressButton,
  'settings.appPin.remove.title': duress.LOCK_COPY.pin.removeTitle, 'settings.appLock.remove.body': duress.LOCK_COPY.pin.removeBody,
  'settings.appPin.remove.withDuress': duress.LOCK_COPY.pin.removeWithDuressBody, 'settings.duress.pin.remove.title': duress.LOCK_COPY.pin.removeDuressTitle,
  'settings.duress.pin.remove.body': duress.LOCK_COPY.pin.removeDuressBody,
  'settings.appPin.prompt.current': duress.LOCK_COPY.pin.prompts.current, 'settings.appPin.prompt.choose': duress.LOCK_COPY.pin.prompts.choose,
  'settings.appPin.prompt.chooseAgain': duress.LOCK_COPY.pin.prompts.chooseAgain, 'settings.duress.pin.prompt.choose': duress.LOCK_COPY.pin.prompts.chooseDuress,
  'settings.duress.pin.prompt.chooseAgain': duress.LOCK_COPY.pin.prompts.chooseDuressAgain,
  'settings.appPin.result.on': duress.LOCK_COPY.pin.results.on, 'settings.appPin.result.changed': duress.LOCK_COPY.pin.results.changed,
  'settings.appPin.result.off': duress.LOCK_COPY.pin.results.off, 'settings.duress.pin.result.set': duress.LOCK_COPY.pin.results.duressSet,
  'settings.duress.pin.result.changed': duress.LOCK_COPY.pin.results.duressChanged, 'settings.duress.pin.result.removed': duress.LOCK_COPY.pin.results.duressRemoved,
  'settings.appPin.result.switched': duress.LOCK_COPY.pin.results.switched,
  'settings.appPassphrase.title': duress.LOCK_COPY.phr.sectionTitle, 'settings.appPassphrase.what': duress.LOCK_COPY.phr.whatNote,
  'settings.appPassphrase.limits': duress.LOCK_COPY.phr.limitsNote, 'settings.appPassphrase.costs': duress.LOCK_COPY.phr.costsNote,
  'settings.appPassphrase.on': duress.LOCK_COPY.phr.onStatus, 'settings.appPassphrase.change': duress.LOCK_COPY.phr.changeButton,
  'settings.appPassphrase.switch': duress.LOCK_COPY.phr.switchButton, 'settings.duress.phr.title': duress.LOCK_COPY.phr.duressTitle,
  'settings.duress.phr.explanation': duress.LOCK_COPY.phr.duressExplanation, 'settings.duress.phr.claim': duress.LOCK_COPY.phr.duressHonestClaim,
  'settings.duress.phr.backup': duress.LOCK_COPY.phr.duressBackupNote, 'settings.duress.phr.needs': duress.LOCK_COPY.phr.duressNeeds,
  'settings.duress.phr.set': duress.LOCK_COPY.phr.duressSetStatus, 'settings.duress.phr.notSet': duress.LOCK_COPY.phr.duressNotSetStatus,
  'settings.duress.phr.add': duress.LOCK_COPY.phr.addDuressButton, 'settings.duress.phr.change': duress.LOCK_COPY.phr.changeDuressButton,
  'settings.duress.phr.remove': duress.LOCK_COPY.phr.removeDuressButton, 'settings.appPassphrase.remove.title': duress.LOCK_COPY.phr.removeTitle,
  'settings.appPassphrase.remove.withDuress': duress.LOCK_COPY.phr.removeWithDuressBody, 'settings.duress.phr.remove.title': duress.LOCK_COPY.phr.removeDuressTitle,
  'settings.duress.phr.remove.body': duress.LOCK_COPY.phr.removeDuressBody,
  'settings.appPassphrase.prompt.current': duress.LOCK_COPY.phr.prompts.current, 'settings.appPassphrase.prompt.choose': duress.LOCK_COPY.phr.prompts.choose,
  'settings.appPassphrase.prompt.chooseAgain': duress.LOCK_COPY.phr.prompts.chooseAgain, 'settings.duress.phr.prompt.choose': duress.LOCK_COPY.phr.prompts.chooseDuress,
  'settings.duress.phr.prompt.chooseAgain': duress.LOCK_COPY.phr.prompts.chooseDuressAgain,
  'settings.appPassphrase.result.on': duress.LOCK_COPY.phr.results.on, 'settings.appPassphrase.result.changed': duress.LOCK_COPY.phr.results.changed,
  'settings.appPassphrase.result.off': duress.LOCK_COPY.phr.results.off, 'settings.duress.phr.result.set': duress.LOCK_COPY.phr.results.duressSet,
  'settings.duress.phr.result.changed': duress.LOCK_COPY.phr.results.duressChanged, 'settings.duress.phr.result.removed': duress.LOCK_COPY.phr.results.duressRemoved,
  'settings.appPassphrase.result.switched': duress.LOCK_COPY.phr.results.switched,
  'settings.appLock.pin.format': pinm.pinFormatError('12345'), 'settings.appLock.pin.notUsable': pinm.PIN_NOT_USABLE_MESSAGE, 'settings.appLock.pin.mismatch': pinm.mismatchMessage('pin'),
  'settings.appLock.phr.length': pinm.passphraseFormatError('too short'), 'settings.appLock.phr.edgeSpace': pinm.passphraseFormatError(' correct horse battery staple'),
  'settings.appLock.phr.control': pinm.passphraseFormatError('correct horse\tbattery staple'), 'settings.appLock.phr.invalidText': pinm.passphraseFormatError('correct horse \uD800 battery staple'),
  'settings.appLock.phr.notUsable': pinm.notUsableMessage('phr'), 'settings.appLock.phr.mismatch': pinm.mismatchMessage('phr'),
  'settings.notifications.limits': notif.notificationsLimitsNote('android'), 'settings.notifications.limitsIos': notif.notificationsLimitsNote('ios'),
  'settings.notifications.statusOff': notif.describeNotificationsStatus({ state: 'off' }), 'settings.notifications.statusOn': notif.describeNotificationsStatus({ state: 'on' }),
  'settings.notifications.denied': notif.describeNotificationsStatus({ state: 'blocked' }),
  'sessions.wipeWarning': sessionsMod.SESSIONS_WIPE_WARNING,
  'sessions.subscription.keyWarning': subsMod.SUBSCRIPTION_KEY_WARNING,
  // wallet/cold-aa.ts keeps no English constants for its screen copy (it lives only in the table): the caption of a
  // single code is what the module hands on, in English.
  'coldAa.requestCaption': coldAa.coldAaQrPartCaption(0, 1),
  // wallet/broadcast-outcome.ts keeps no English constants: these entries are what it hands on (a describer's title, an
  // error's message, the English sentence of an open outcome), made in English.
  'broadcast.unknown.title': BCAST_HANDED_ON.describe(BCAST_HANDED_ON.unknown('tx', true, 'timeout')).title,
  'broadcast.handedOver.title': BCAST_HANDED_ON.describe(new bcast.BroadcastAlreadyHandedOverError('0x01')).title,
  'broadcast.handedOver': new bcast.BroadcastAlreadyHandedOverError('0x01').message,
  'broadcast.handedOverUnlisted': new bcast.BroadcastAlreadyHandedOverError('0x01', { listed: false }).message,
  'broadcast.open.title': BCAST_HANDED_ON.describe(BCAST_HANDED_ON.unknown('userop', true, 'server-error')).title,
  'broadcast.tx.openUnlisted': bcast.broadcastOutcomeSentence('tx', false, 'connection'),
  'broadcast.userop.open': bcast.broadcastOutcomeSentence('userop', true, 'server-error'),
  'broadcast.userop.openUnlisted': bcast.broadcastOutcomeSentence('userop', false, 'connection'),
  'broadcast.open': BCAST_HANDED_ON.sentenceOf(BCAST_HANDED_ON.describe({ name: 'BroadcastUnansweredError', message: 'm', reason: 'connection' })),
  // Slice p31-10: the "nonce too low" outcome whose lookup by hash failed.
  'broadcast.nonceUsed.title': BCAST_HANDED_ON.describe(BCAST_HANDED_ON.unknown('tx', true, 'nonce-used')).title,
  'broadcast.tx.nonceUsedUnlisted': bcast.broadcastOutcomeSentence('tx', false, 'nonce-used'),
  // Phase 23 item 8 (the third pass): the constants Bridge, Multisig and Home show through the accessor.
  'multisig.refused.guardians': MS.multisigFeatureRefusal('guardians'), 'multisig.refused.inheritance': MS.multisigFeatureRefusal('inheritance'),
  'multisig.refused.passkeys': MS.multisigFeatureRefusal('passkeys'), 'multisig.refused.sessionKeys': MS.multisigFeatureRefusal('session-keys'),
  'multisig.refused.eip7702': MS.multisigFeatureRefusal('eip7702'), 'multisig.refused.ownerRotation': MS.multisigFeatureRefusal('owner-rotation'),
  // wallet/imported-keys.ts keeps no English constants for these: the entries are what accountsBackupHint hands on.
  'settings.protect.unreadable': PHRASE_UNREADABLE_MESSAGE, 'accounts.backupHint.phraseOnly': ikeys.accountsBackupHint(false),
  'accounts.backupHint.imported': ikeys.accountsBackupHint(true),
  // Phase 28 item 5: the preview and Solana constants the modules export (the screens localize them).
  'preview.aaNote': aa.aaPreviewNote({ calls: [{}] }), 'preview.aaBatch.note': aa.aaPreviewNote({ calls: [{}, {}] }),
  ...P29K_CONSTANTS,
  ...P29L_CONSTANTS,
  ...P29M_CONSTANTS,
  ...P29N_CONSTANTS,
  ...P29P_CONSTANTS,
};
{
  const bad = Object.entries(CONSTANTS).filter(([id, v]) => en[id] !== v).map(([id, v]) => `${id}: ${JSON.stringify(en[id])} ≠ ${JSON.stringify(v)}`);
  check(`the ${Object.keys(CONSTANTS).length} entries that the wallet modules also export (or, for wallet/broadcast-outcome.ts, hand on) equal those values byte for byte`, bad.length === 0, bad.slice(0, 4).join('; '));
  check('…the smart-account label for an unknown type is "Smart account" (the fall-through)', aa.smartAccountAddressLabel({ accountType: 'other' }) === 'Smart account');
}

// ---------------------------------------------------------------------------
console.log('check-i18n: the same English from the new text functions as from the old ones');
// ---------------------------------------------------------------------------
{
  const phrases = ['unknown', 'protected', 'unprotected'];
  const bad = [];
  for (const f of R.FEATURE_READINESS) {
    if (RT.readinessTitleText(f) !== f.title) bad.push(`${f.id} title`);
    for (const ph of phrases) if (RT.readinessReasonText(f, ph) !== R.readinessDisplayReason(f, ph)) bad.push(`${f.id} reason (${ph})`);
    if (RT.readinessStatusText(f.status) !== R.READINESS_STATUS_LABEL[f.status]) bad.push(`${f.id} status`);
    const oldNote = f.status === 'mainnet-ok' ? 'Cleared by the checklist.' : f.enforced
      ? 'Switched off on main networks in this build; it works on the test networks.'
      : 'Still works on mainnet in this build; not yet cleared for real funds.';
    if (RT.readinessEnforcementText(f) !== oldNote) bad.push(`${f.id} note`);
    if (RT.readinessEvidenceText(f) !== R.readinessEvidenceLine(f)) bad.push(`${f.id} evidence`);
    if (RT.readinessCardTitleText(f) !== `${f.title}: test networks only`) bad.push(`${f.id} card`);
  }
  check(`readiness: all ${R.FEATURE_READINESS.length} rows — title, reason for each of the 3 phrase states, status chip, enforcement line, evidence line, card title — equal the old text`,
    bad.length === 0, bad.join(', '));
  check('readiness: the intro and the hint equal READINESS_INTRO and READINESS_TESTNET_HINT',
    RT.readinessIntroText() === R.READINESS_INTRO && RT.readinessHintText() === R.READINESS_TESTNET_HINT);
  check('readiness: every row has a title and a reason entry', R.FEATURE_READINESS.every((f) => RT.readinessTitleId(f.id) in en && RT.readinessReasonId(f.id) in en));
}
{
  const oldUnread = (n) => (n === 0 ? 'No unread entries.' : n === 1 ? '1 unread entry.' : `${n} unread entries.`);
  const oldLink = (n) => (n > 0 ? `Inbox (${n} unread)` : 'Inbox');
  const oldKind = { 'recurring-due': 'Recurring payment', 'swap-due': 'Recurring swap', takeover: 'Security alert', 'price-alert': 'Price alert', sent: 'Sent', replacement: 'Speed-up or cancellation' };
  const oldVia = { 'in-app': 'shown in the wallet', notification: 'phone notification', scheduled: 'phone reminder set for this time' };
  const oldTarget = { Sessions: 'Opens the Sessions screen', Inheritance: 'Opens the Inheritance screen', PriceAlerts: 'Opens the price alerts', Activity: 'Opens Activity' };
  check('inbox: the unread line, the Home link and the kind / via / target labels are the old text',
    [0, 1, 2, 41].every((n) => inbox.inboxUnreadText(n) === oldUnread(n) && inbox.inboxLinkText(n) === oldLink(n)) &&
      Object.entries(oldKind).every(([k, v]) => inbox.inboxKindLabel(k) === v) &&
      Object.entries(oldVia).every(([k, v]) => inbox.inboxViaLabel(k) === v) &&
      Object.entries(oldTarget).every(([k, v]) => inbox.inboxTargetHint(k) === v));
  const now = 1_000_000;
  check('lock: the PIN and passphrase messages are the old text (wrong, wrong with a wait, too many, wait over, no PIN)',
    pin.pinAttemptMessage({ kind: 'wrong', fails: 1, until: 0 }, now) === 'Wrong PIN. Try again.' &&
      pin.pinAttemptMessage({ kind: 'wrong', fails: 5, until: now + 30_000 }, now) === 'Wrong PIN. Try again in 30 seconds.' &&
      pin.pinAttemptMessage({ kind: 'wait', until: now + 1_000 }, now) === 'Too many wrong PINs. Try again in 1 second.' &&
      pin.pinAttemptMessage({ kind: 'wait', until: now + 3_600_000 }, now) === 'Too many wrong PINs. Try again in 60 minutes.' &&
      pin.pinAttemptMessage({ kind: 'wait', until: now - 1 }, now) === 'You can enter your PIN again.' &&
      pin.pinAttemptMessage({ kind: 'wrong', fails: 1, until: 0, lock: 'phr' }, now) === 'Wrong passphrase. Try again.' &&
      pin.pinAttemptMessage({ kind: 'wait', until: now + 29_000, lock: 'phr' }, now) === 'Too many wrong passphrases. Try again in 29 seconds.' &&
      pin.pinAttemptMessage({ kind: 'no-pin' }, now) === 'No app PIN is set on this phone.');
  check('a11y: links are spoken as before ("Send ↗" → "Send"), the Send hint names the coin, the second row of a transaction says so',
    spokenLinkText('Send ↗') === 'Send' && spokenLinkText('Passkey ✓') === 'Passkey' && spokenLinkText('Upgraded ✓') === 'Upgraded' &&
      spokenLinkText('Inheritance (demonstration)') === 'Inheritance (demonstration)' && sendLinkHint('test ETH') === 'Sends test ETH' &&
      activityRowSpokenLead({ sentence: 'x', loading: false, sameAsAbove: true, loadingLabel: 'y' }) === 'Same transaction as the row above. ');
  const banners = EVM_PROFILES.map((p) => p.bannerText).filter((b) => b !== null);
  const custom = 'TESTNET — Linea Sepolia test mode is on (a network you added). Amounts are test ETH, not real funds.';
  check(`the TESTNET banner: every built-in profile's sentence (${banners.length}) and a network the user added are shown unchanged in English`,
    banners.length === EVM_TEST_PROFILES.length && [...banners, custom, 'Something else'].every((b) => testnetBannerText(b) === b) &&
      banners.every((b) => b === I.t('banner.testnet', { network: /^TESTNET — (.+) test mode/.exec(b)[1] })));
  check('…in Spanish the network name (even a typed one) is put back unchanged into the Spanish sentence', (() => {
    I.setActiveLanguage('es');
    try {
      return testnetBannerText(custom) === 'RED DE PRUEBA: el modo de prueba Linea Sepolia está activado (una red que añadiste). Los importes son ETH de prueba, no fondos reales.' &&
        testnetBannerText(banners[0]).includes('Sepolia') && testnetBannerText('Something else') === 'Something else';
    } finally {
      I.setActiveLanguage('en');
    }
  })());
}

// ---------------------------------------------------------------------------
console.log('check-i18n: formatting (times follow the language; amounts never do)');
// ---------------------------------------------------------------------------
{
  const now = Date.UTC(2026, 9, 19, 12, 0, 0);
  const s = Math.floor(now / 1000);
  const entries = [
    { timestamp: null, confirmed: false }, { timestamp: null, confirmed: true, blockHeight: 1234 }, { timestamp: s - 5, confirmed: true },
    { timestamp: s - 600, confirmed: true }, { timestamp: s - 7_200, confirmed: true }, { timestamp: s - 86_400 * 3, confirmed: true },
    { timestamp: Date.UTC(2026, 0, 1, 12) / 1000, confirmed: true }, { timestamp: Date.UTC(2025, 8, 30, 12) / 1000, confirmed: true },
  ];
  check(`English Activity times are history.ts timestampLabel byte for byte (${entries.length} cases)`, entries.every((e) => localTimestampLabel(e, now, 'en') === timestampLabel(e, now)));
  const esOut = entries.map((e) => localTimestampLabel(e, now, 'es', false));
  check('Spanish times use the Spanish words (fixed month table without Intl)',
    esOut[0] === 'pendiente' && esOut[1] === 'bloque 1234' && esOut[2] === 'justo ahora' && esOut[3] === 'hace 10 min' && esOut[4] === 'hace 2 h' &&
      esOut[6] === '1 ene 2026' && esOut[7] === '30 sept 2025', JSON.stringify(esOut));
  const viaIntl = localTimestampLabel(entries[6], now, 'es', true);
  const intlDirect = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(entries[6].timestamp * 1000));
  check('with Intl, the Spanish date is Intl.DateTimeFormat("es", day / short month / year) exactly', viaIntl === intlDirect, viaIntl);
  const realIntl = globalThis.Intl;
  globalThis.Intl = undefined;
  const noIntl = localTimestampLabel(entries[6], now, 'es', true);
  const noIntlSep = decimalSeparatorsFor('es');
  globalThis.Intl = realIntl;
  check('without Intl the date falls back to the fixed table, and the separators to their defaults', noIntl === '1 ene 2026' && noIntlSep.decimal === ',' && noIntlSep.group === '.');
  check('the locale separators are read (en "." and ","; es "," and "."), for a later slice', JSON.stringify(decimalSeparatorsFor('en')) === JSON.stringify({ decimal: '.', group: ',' }) &&
    JSON.stringify(decimalSeparatorsFor('es')) === JSON.stringify({ decimal: ',', group: '.' }));
  // The exact-amount rules: the same strings whatever the language.
  const amounts = () => [
    aa.exactAmountText(123_456_789_012_345_678n, 18), aa.exactAmountText(1n, 18), aa.exactAmountText(1_500_000n, 6),
    formatBalanceDisplay(107_672_250_846n, 18), formatBalanceDisplay(1_234_567_890_000_000_000_000n, 18), formatBalanceDisplay(0n, 8),
  ];
  const enAmounts = amounts();
  I.setActiveLanguage('es');
  const esAmounts = amounts();
  I.setActiveLanguage('en');
  check('the exact amount strings are byte-identical in English and in Spanish (no amount is localized)',
    JSON.stringify(enAmounts) === JSON.stringify(esAmounts) && enAmounts[0] === '0.123456789012345678' && enAmounts[1] === '0.000000000000000001' && enAmounts[3] === '< 0.000001',
    JSON.stringify(esAmounts));
  check('…and under English they are the strings the older suites pin', enAmounts[2] === '1.5' && enAmounts[5] === '0');
}

// ---------------------------------------------------------------------------
console.log('check-i18n: source scans (the accessor is the one door to the tables)');
// ---------------------------------------------------------------------------
function sourceFiles() {
  const out = [{ f: 'App.tsx', src: read('App.tsx') }];
  (function walk(dir) {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push({ f: relative(APP, p), src: readFileSync(p, 'utf8') });
    }
  })(SRC);
  return out;
}
const FILES = sourceFiles();
function collapseJsx(raw) {
  const lines = raw.split(/\r\n|\n|\r/);
  let last = 0;
  for (let i = 0; i < lines.length; i++) if (/[^ \t]/.test(lines[i])) last = i;
  let str = '';
  for (let i = 0; i < lines.length; i++) {
    let x = lines[i].replace(/\t/g, ' ');
    if (i !== 0) x = x.replace(/^[ ]+/, '');
    if (i !== lines.length - 1) x = x.replace(/[ ]+$/, '');
    if (x) { if (i !== last) x += ' '; str += x; }
  }
  return str.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}
/** Every use of the accessor's call-site forms in one file. */
function scanFile({ f, src }) {
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const r = { tx: [], tIds: [], tLiteral: [], tExpr: [], tOutsideText: [], literals: new Set() };
  const strOf = (n) => (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : null);
  (function visit(n, inText) {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const name = n.expression.text;
      const arg = n.arguments[0] ? strOf(n.arguments[0]) : null;
      if (name === 'tx' && arg !== null) r.tx.push(arg);
      if (name === 't' && arg !== null) r.tIds.push(arg);
    }
    const s = strOf(n);
    if (s !== null) r.literals.add(s);
    if (ts.isJsxText(n)) {
      const c = collapseJsx(n.text);
      if (c.trim()) { r.literals.add(c); r.literals.add(c.trim()); }
    }
    let text = inText;
    if (ts.isJsxElement(n)) {
      const tag = n.openingElement.tagName.getText(sf);
      if (tag === 'Text') text = true;
      // The shared text field (src/ui/TextField.tsx) draws its children inside
      // its label's <Text>; its props are not drawn there.
      if (tag === 'TextField') {
        visit(n.openingElement, inText);
        for (const c of n.children) visit(c, true);
        return;
      }
      if (tag === 'T') {
        if (!inText) r.tOutsideText.push(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1);
        for (const c of n.children) {
          if (ts.isJsxText(c)) { const v = collapseJsx(c.text).trim(); if (v) r.tLiteral.push(v); }
          else if (ts.isJsxExpression(c) && c.expression) r.tExpr.push(c.expression.getText(sf));
        }
      }
    }
    ts.forEachChild(n, (ch) => visit(ch, text));
  })(sf, false);
  return r;
}
const SCANS = FILES.map((x) => ({ f: x.f, ...scanFile(x) }));
const isEntryOrDecorated = (text) => I.idOfEnglish(text) !== null || I.localizeIn('es', text) !== text;
{
  const app = SCANS.filter((s) => !s.f.startsWith('src/i18n/'));
  const txAll = app.flatMap((s) => s.tx.map((v) => [s.f, v]));
  const txBad = txAll.filter(([, v]) => I.idOfEnglish(v) === null);
  check(`every tx('…') literal is a placeholder-free English entry (${txAll.length} calls)`, txAll.length >= 60 && txBad.length === 0, txBad.slice(0, 3).map((x) => x.join(': ')).join('; '));
  const tLit = app.flatMap((s) => s.tLiteral.map((v) => [s.f, v]));
  const tLitBad = tLit.filter(([, v]) => !isEntryOrDecorated(v));
  check(`every <T>text</T> is an English entry (or a decorated one) (${tLit.length} uses)`, tLit.length >= 30 && tLitBad.length === 0, tLitBad.slice(0, 3).map((x) => x.join(': ')).join('; '));
  const tExpr = app.flatMap((s) => s.tExpr.map((v) => [s.f, v]));
  const allowedCalls = /^lockScreenHint\(reconciled\.startedLocked\)$/;
  const exportedNames = new Map(Object.entries({
    NOTIFICATIONS_SECTION_TITLE: 'settings.notifications',
    SCREEN_PROTECTION_TITLE: 'settings.section.privacy', SCREEN_PROTECTION_SWITCH_LABEL: 'settings.screenProtection.switch',
    SCREEN_PROTECTION_PLATFORM_NOTE: 'settings.screenProtection.platform',
    SCREEN_PROTECTION_ALWAYS_NOTE: 'settings.screenProtection.always', SPENDING_SECTION_TITLE: 'settings.section.spending',
    WATCHED_ADDRESS_RECEIVE_NOTE: 'receive.watched.note', MULTISIG_RECEIVE_NOTE: 'receive.multisig.note', RECOVERED_NOT_DERIVABLE_NOTE: 'receive.recovered.note',
    LOAD_MORE_RETRY_FOOTER: 'activity.loadMoreRetry', SEND_RECIPIENT_NAMES_HINT: 'send.recipient.namesHint',
  }));
  // `text` is Home's cardLink (its callers pass English literals, scanned as literals below).
  // Phase 22 polish: an app-lock note picked by the lock's kind,
  // `<kind> === 'phr' ? <passphrase constant> : <PIN constant>`, both known.
  const lockKindPick = (v) => {
    const m = /^(settingsLockKind|inboxLockKind) === 'phr' \? ([A-Z_]+) : ([A-Z_]+)$/.exec(v);
    return m !== null && exportedNames.has(m[2]) && exportedNames.has(m[3]) && m[2].includes('PASSPHRASE') && m[3].includes('PIN');
  };
  const tExprBad = tExpr.filter(([, v]) => !(v === 'text' || allowedCalls.test(v) || exportedNames.has(v) || lockKindPick(v) || P29K_T_EXPRS.has(v) || P29L_T_EXPRS.has(v) || P29N_T_EXPRS.has(v) || P29P_T_EXPRS.has(v)));
  check(`every <T>{…}</T> is a known constant, a PIN / passphrase pair picked by the lock's kind, lockScreenHint(…), Home's link text or one of the slice p29-K, p29-L, p29-N and p29-P expressions (${tExpr.length} uses)`, tExprBad.length === 0, tExprBad.map((x) => x.join(': ')).join('; '));
  const picks = tExpr.filter(([, v]) => lockKindPick(v));
  // The app-lock notes' two forms live only in the string table: Settings and the Inbox pick the entry by the lock's
  // kind through t(), the passphrase's entry first.
  const KIND_PICKS = [
    ['src/screens/settings/PrivacySection.tsx', 'settingsLockKind', 'settings.autoLock.hintWithPassphrase', 'settings.autoLock.hintWithPin'],
    ['src/screens/settings/PrivacySection.tsx', 'settingsLockKind', 'settings.autoLock.withPassphraseNote', 'settings.autoLock.withPinNote'],
    ['src/screens/settings/ScreenProtectionSection.tsx', 'settingsLockKind', 'settings.screenProtection.withPassphrase', 'settings.screenProtection.withPin'],
    ['src/screens/settings/ScreenProtectionSection.tsx', 'settingsLockKind', 'settings.notifications.offWithPassphrase', 'settings.notifications.offWithPin'],
    ['src/screens/InboxScreen.tsx', 'inboxLockKind', 'inbox.passphraseNote', 'inbox.pinNote'],
  ];
  const pickedByKind = (text) => KIND_PICKS.every(([rel, kind, phr, pin]) => text(rel).includes(`{${kind} === 'phr' ? t('${phr}') : t('${pin}')}`));
  check(`…the kind-picked app-lock notes: Settings' auto-lock hint and note, screen protection and notifications, and the inbox note, each through t() (and none through <T>: ${picks.length})`,
    picks.length === 0 && pickedByKind(read));
  check('…mutant caught (polish): a pair whose passphrase branch asks for the PIN entry',
    !pickedByKind((rel) => read(rel).replace("t('settings.autoLock.hintWithPassphrase')", "t('settings.autoLock.hintWithPin')")));
  check('…and each of those constants is an entry with the same English',
    [...exportedNames.values()].every((id) => id in en && (CONSTANTS[id] === undefined || CONSTANTS[id] === en[id])));
  const outside = app.flatMap((s) => s.tOutsideText.map((l) => `${s.f}:${l}`));
  check('every <T> sits inside a <Text> (it renders a bare string)', outside.length === 0, outside.join(', '));
  const sample = (body) => scanFile({ f: 'sample.tsx', src: `const a = (\n${body}\n);` }).tOutsideText;
  const fieldChild = sample('<TextField look={look} theme={theme} field={field}>\n<T>Amount</T>\n</TextField>');
  const fieldProp = sample('<TextField look={look} theme={theme} field={field} placeholder={<T>Amount</T>}>\n{field.text}\n</TextField>');
  const viewChild = sample('<View>\n<T>Amount</T>\n</View>');
  check('…a <T> among the children of the shared TextField is inside a <Text> (the piece draws them in its label), a <T> in one of its props or in a <View> is not',
    fieldChild.length === 0 && fieldProp.length === 1 && viewChild.length === 1, JSON.stringify({ fieldChild, fieldProp, viewChild }));
  const tIds = app.flatMap((s) => s.tIds.map((v) => [s.f, v]));
  const tIdBad = tIds.filter(([, v]) => !(v in en));
  check(`every t('id') names an existing entry (${tIds.length} calls)`, tIds.length >= 80 && tIdBad.length === 0, tIdBad.slice(0, 3).map((x) => x.join(': ')).join('; '));
  const tables = FILES.filter((x) => !x.f.startsWith('src/i18n/') && /from '[^']*i18n\/(en|es)(\.ts)?'/.test(x.src)).map((x) => x.f);
  check('only the accessor reads the tables (no file outside src/i18n imports en.ts or es.ts)', tables.length === 0, tables.join(', '));
}
// Pass p22b: the cheap migrations. Each has a Spanish line, and each call
// site goes through the accessor.
{
  const P22B = {
    'accounts.title': 'Cuentas',
    'settings.section.recordsBackup': 'Copia de seguridad de los registros',
    'settings.section.appPin': 'PIN de la aplicación',
    'settings.appLock.switch': 'Usar un PIN o una contraseña para desbloquear',
    'settings.customNetworks.add': 'Añadir una red personalizada',
    // Slice p29-N replaced the Spanish draft "0x… o nombre ENS" with a shorter one; the English is unchanged.
    'send.recipient.placeholder.names': '0x… o ENS',
    'send.recipient.namesHint': 'Introduce una dirección de Ethereum (0x…) o un nombre ENS como nick.eth.',
    'receive.request.title': 'Solicitar un importe',
  };
  check('p22b: eight more entries, each with its Spanish line, which localize gives for the English',
    Object.entries(P22B).every(([id, spanish]) => typeof en[id] === 'string' && es[id] === spanish && I.localizeIn('es', en[id]) === spanish));
  const src = (rel) => read(rel);
  const sites = {
    accountsSection: src('src/components/AccountsSection.tsx').includes('<T>Accounts</T>'),
    switcher: src('src/components/AccountSwitcher.tsx').includes('<T>Accounts</T>'),
    recordsBackup: src('src/screens/RecordsBackupSection.tsx').includes("{t('settings.section.recordsBackup')}"),
    appPin: readScreen(appSource, 'Settings', 'ScrollView').includes('{localizeText(copy.sectionTitle)}') && (readScreen(appSource, 'Settings', 'ScrollView').match(/t\('settings\.appLock\.switch'\)/g) ?? []).length === 2,
    customNetwork: readScreen(appSource, 'Settings', 'ScrollView').includes('<Button title="Add a custom network"'),
    sendPlaceholder: src('src/screens/SendScreen.tsx').includes('placeholder={localize(sendRecipientPlaceholder({'),
    sendHint: src('src/screens/SendScreen.tsx').includes("{t('send.recipient.namesHint')}"),
    receive: src('src/components/PaymentRequestViews.tsx').includes('<T>Request an amount</T>') && src('src/components/PaymentRequestViews.tsx').includes('title="Request an amount"'),
  };
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …and every call site goes through the accessor (<T>, localize, t, or the Button sink)', Object.values(sites).every(Boolean), JSON.stringify(sites));
  check('…mutant caught (p22b): a Spanish line missing for one of them', !(() => { const e2 = { ...es }; delete e2['accounts.title']; return Object.keys(P22B).every((id) => e2[id] !== undefined); })());
}
// Entries that nothing shows any more and that stay in the table until its
// reviewers remove them, each with the reason. The bridge's two "sent too long
// ago" sentences have not been shown since the receiving network is searched
// from the sending transaction's time and a CCTP mint is decided by usedNonces,
// so no transfer is refused as too old; their English constants were kept,
// unused, only because this table pinned them. check-bridge still holds their
// English and how a refusal carrying one would be shown.
const UNUSED_KEPT = new Map([
  ['bridge.logTooOld', 'no longer shown: no bridge transfer is refused as too old'],
  ['bridge.logTooOldCctp', 'no longer shown: no CCTP transfer is refused as too old'],
]);
// No unused ids: every entry is reached from the app's source, or is kept
// unused by UNUSED_KEPT (`kept`).
function unusedIds(table, scans, kept = UNUSED_KEPT) {
  const app = scans.filter((s) => !s.f.startsWith('src/i18n/en') && !s.f.startsWith('src/i18n/es'));
  const literals = new Set(app.flatMap((s) => [...s.literals]));
  const decorated = new Set([...literals].map((v) => /^(✓\s+)?(.*?)(\s+[↗✓])?$/s.exec(v)?.[2]).filter(Boolean));
  const idRefs = new Set([...literals].filter((v) => v in table));
  const computed = new Set(R.FEATURE_READINESS.flatMap((f) => [RT.readinessTitleId(f.id), RT.readinessReasonId(f.id)]));
  // Constants: an entry whose English is exported by a wallet module and shown through a sink.
  const constants = new Set(Object.keys(CONSTANTS));
  return Object.keys(table).filter((id) => {
    const text = table[id];
    return !(idRefs.has(id) || computed.has(id) || constants.has(id) || kept.has(id) || literals.has(text) || decorated.has(text));
  });
}
{
  // Each kept entry is in the table and is unused without the list, so the
  // list hides nothing that the app reaches.
  const keptOk = (kept) => {
    const without = unusedIds(en, SCANS, new Map());
    return [...kept.keys()].every((id) => id in en && without.includes(id));
  };
  check(`the ${UNUSED_KEPT.size} entries kept unused (${[...UNUSED_KEPT.keys()].join(', ')}) are in the table, and nothing in the app reaches them`, keptOk(UNUSED_KEPT));
  check('…mutant caught: an entry the app shows (bridge.intro) listed as kept unused', !keptOk(new Map([...UNUSED_KEPT, ['bridge.intro', 'x']])));
  check('…mutant caught: without the kept list the two entries count as unused',
    unusedIds(en, SCANS, new Map()).filter((id) => UNUSED_KEPT.has(id)).length === UNUSED_KEPT.size);
}
{
  const unused = unusedIds(en, SCANS);
  check('no unused ids: every entry is named by id, computed for a readiness row, exported by a wallet module, or its English still stands at a call site',
    unused.length === 0, unused.join(', '));
}

// Phase 23 item 8 (the third pass): the multisig functions whose text is
// shared or stored, which must build no text through the accessor.
const SHARED_TEXT_FUNCTIONS = ['exportMultisigAccount', 'multisigRequestShareText', 'encodeMultisigRequestPayload', 'encodeMultisigApprovalPayload', 'multisigShapeLabel', 'multisigDisplayName', 'describeMultisigCall'];
function fnBodyOf(src, name) {
  const at = src.indexOf(`export function ${name}(`);
  return at < 0 ? '' : src.slice(at, src.indexOf('\n}\n', at) + 2);
}
function sharedTextsPlainFor(src) {
  return SHARED_TEXT_FUNCTIONS.every((n) => fnBodyOf(src, n) !== '' && !/\b(?:t|tx|localize)\(/.test(fnBodyOf(src, n)));
}

let ITEM8_MUTANTS = 0;
let ITEM8_CAUGHT = 0;
function caught8(name, wasCaught) {
  ITEM8_MUTANTS += 1;
  if (wasCaught) ITEM8_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
// ---------------------------------------------------------------------------
console.log('check-i18n: the second localisation pass (phase 23 item 8)');
// ---------------------------------------------------------------------------
// The entries migrated in this pass are those the fixture records with
// "base": "5cb4601". Here: the ids, their Spanish draft, the screens they come
// from, the sentences the wallet modules now build through the table, and
// mutants.
{
  const ITEM8 = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '5cb4601').map(([id]) => id));
  const AREAS = ['send.aa.', 'aa.', 'staking.', 'settings.', 'accounts.', 'recordsBackup.', 'sessions.', 'dca.', 'subscriptionKey.', 'swap.', 'broadcast.', 'coldAa.'];
  check(`phase 23 item 8: ${ITEM8.length} ids migrated from 5cb4601, each from the screens of this pass, each with a Spanish draft that differs from the id`,
    ITEM8.length >= 650 && ITEM8.every((id) => AREAS.some((a) => id.startsWith(a)) && typeof es[id] === 'string' && es[id] !== id),
    ITEM8.filter((id) => !AREAS.some((a) => id.startsWith(a)) || typeof es[id] !== 'string').slice(0, 5).join(', '));
  // A handful of exact English entries, one per screen.
  const EXACT = {
    'send.aa.button.send': 'Send {symbol} from smart account',
    'send.aa.included': 'Included on-chain.',
    'settings.appPassphrase.title': 'App passphrase',
    'settings.wipe.sure.body': 'Without your written recovery phrase, the funds controlled by this wallet will be unrecoverable by anyone, forever.',
    'accounts.row.derivation': '{address} · derivation index {index}',
    'sessions.field.payments': 'Number of payments (1–{max}; sets the expiry)',
    'swap.sold': 'Sold {sell} {sellSymbol} for at least {minBuy} {buySymbol} (guaranteed minimum after slippage). The exact amount received is on the transaction.',
    'staking.source': 'Source: {source}, read {read}.',
    'broadcast.detail': '{sentence}\n\nTechnical detail: {technical}',
  };
  check('…exact English for one entry of each screen (Send, Settings incl. "App passphrase", Accounts, Sessions, Swap, Staking, the broadcast outcome)',
    Object.entries(EXACT).every(([id, v]) => en[id] === v), Object.entries(EXACT).filter(([id, v]) => en[id] !== v).map(([id]) => id).join(', '));
  check('…the phase-22 leftover "App passphrase" is shown through the table, in Spanish "Contraseña de la aplicación"',
    duress.LOCK_COPY.phr.sectionTitle === en['settings.appPassphrase.title'] && I.localizeIn('es', 'App passphrase') === 'Contraseña de la aplicación');
  // Sentences a wallet module now builds through t(): the same English as before.
  const fmt = (w) => `${w} wei`;
  check('aa.ts aaSelfPaidFeeSentence: the three sentences are the earlier English (no deposit / deposit covers / deposit first)',
    aa.aaSelfPaidFeeSentence({ fee: 10n }, fmt) === 'The smart account pays its own gas from its own balance.' &&
      aa.aaSelfPaidFeeSentence({ fee: 10n, deposit: 20n }, fmt) === `The smart account's EntryPoint deposit (20 wei) covers this whole worst-case fee, so nothing for gas comes from its balance; the deposit is reduced by what the operation actually uses.` &&
      aa.aaSelfPaidFeeSentence({ fee: 10n, deposit: 3n }, fmt) === `The fee comes first from the smart account's EntryPoint deposit (3 wei); its balance tops the deposit up by the rest of the worst case, up to 7 wei. What the operation does not use stays in the deposit for later fees; it does not return to the balance.`);
  check('duress.ts backupCheckLabel: "word 3 and word 9" in English, the Spanish words in Spanish', (() => {
    const enLabel = duress.backupCheckLabel([2, 8]);
    I.setActiveLanguage('es');
    try {
      return enLabel === 'word 3 and word 9' && duress.backupCheckLabel([2, 8]) === 'la palabra 3 y la palabra 9';
    } finally {
      I.setActiveLanguage('en');
    }
  })());
  const pseudoUnknown = { name: 'BroadcastOutcomeUnknownError', kind: 'tx', hash: '0xab', chain: 'eip155:11155111', recorded: true, technical: 'timed out' };
  const outcome = bcast.describeBroadcastOutcome(pseudoUnknown);
  const handed = bcast.describeBroadcastOutcome({ name: 'BroadcastAlreadyHandedOverError' });
  check('broadcast-outcome.ts: the title and the sentence through the table are the entries, the technical line as before',
    outcome.title === catalogEnglish('broadcast.unknown.title') && outcome.detail === `${catalogEnglish('broadcast.tx.unknown', { seconds: 60, poll: 15 })}\n\nTechnical detail: Transaction hash: 0xab. timed out` &&
      handed.title === catalogEnglish('broadcast.handedOver.title') && handed.detail === catalogEnglish('broadcast.handedOver') &&
      bcast.broadcastOutcomeSentence('userop', true) === catalogEnglish('broadcast.userop.unknown', { seconds: 60 }) &&
      bcast.broadcastOutcomeSentence('tx', false) === catalogEnglish('broadcast.tx.unknownUnlisted', { seconds: 60 }) &&
      bcast.broadcastOutcomeSentence('userop', false) === catalogEnglish('broadcast.userop.unknownUnlisted', { seconds: 60 }) &&
      BCAST_HANDED_ON.sentenceOf(bcast.describeBroadcastOutcome(new P29P_ENGINE.BroadcastTimeoutError('eth_sendRawTransaction', 60_000))) === catalogEnglish('broadcast.unknown', { seconds: 60 }));
  // The bounded-broadcast follow-ups: the open-outcome forms (an HTTP 5xx or a
  // dropped connection) through the table are the table's entries.
  const openErr = { name: 'BroadcastOutcomeUnknownError', kind: 'userop', hash: '0xcd', chain: 'eip155:11155111', recorded: false, technical: 'x', reason: 'server-error' };
  const openOut = bcast.describeBroadcastOutcome(openErr);
  check('broadcast-outcome.ts: an open outcome (server error / dropped connection) has its own title and sentences through the table, never "within 60 seconds"',
    new bcast.BroadcastOutcomeUnknownError({ kind: 'tx', hash: '0x01', chain: 'eip155:11155111', recorded: true, technical: 't', reason: 'server-error' }).message === catalogEnglish('broadcast.tx.open', { poll: 15 }) &&
      bcast.broadcastOutcomeSentence('tx', true, 'connection') === catalogEnglish('broadcast.tx.open', { poll: 15 }) &&
      bcast.broadcastOutcomeSentence('userop', false, 'server-error') === catalogEnglish('broadcast.userop.openUnlisted') &&
      bcast.broadcastOutcomeSentence('tx', true) === catalogEnglish('broadcast.tx.unknown', { seconds: 60, poll: 15 }) &&
      openOut.title === catalogEnglish('broadcast.open.title') && openOut.detail === `${catalogEnglish('broadcast.userop.openUnlisted')}\n\nTechnical detail: UserOperation hash: 0xcd. x` &&
      ['broadcast.open.title', 'broadcast.tx.open', 'broadcast.tx.openUnlisted', 'broadcast.userop.open', 'broadcast.userop.openUnlisted', 'broadcast.open'].every((id) => !/within \{seconds\}|60 seconds/.test(en[id]) && typeof es[id] === 'string' && es[id] !== en[id]));
  // Slice p31-10: the 'nonce-used' outcome of a regular transaction (a "nonce too low" answer whose lookup by hash
  // failed) through the table is the table's entries, has its own title, and in Spanish differs from English.
  const nonceErr = { name: 'BroadcastOutcomeUnknownError', kind: 'tx', hash: '0xef', chain: 'eip155:11155111', recorded: true, technical: 'y', reason: 'nonce-used' };
  const nonceOut = bcast.describeBroadcastOutcome(nonceErr);
  check('broadcast-outcome.ts (slice p31-10): the nonce-used outcome has its own title and sentences through the table, never "within 60 seconds" and never "not sent"',
    new bcast.BroadcastOutcomeUnknownError({ kind: 'tx', hash: '0x01', chain: 'eip155:11155111', recorded: true, technical: 't', reason: 'nonce-used' }).message === catalogEnglish('broadcast.tx.nonceUsed', { poll: 15 }) &&
      bcast.broadcastOutcomeSentence('tx', true, 'nonce-used') === catalogEnglish('broadcast.tx.nonceUsed', { poll: 15 }) &&
      bcast.broadcastOutcomeSentence('tx', false, 'nonce-used') === catalogEnglish('broadcast.tx.nonceUsedUnlisted') &&
      bcast.broadcastOutcomeReasonOf(nonceErr) === 'nonce-used' &&
      nonceOut.title === catalogEnglish('broadcast.nonceUsed.title') && nonceOut.detail === `${catalogEnglish('broadcast.tx.nonceUsed', { poll: 15 })}\n\nTechnical detail: Transaction hash: 0xef. y` &&
      P31_10_NEW.every((id) => !/within \{seconds\}|60 seconds|not sent|nothing was sent/i.test(en[id]) && typeof es[id] === 'string' && es[id] !== en[id]));
  // Call sites: the shared receipt lines and the Row sinks.
  const sendSrc = partsText(appSource, screenParts(appSource, 'Send'));
  // The Staking screen's parts read as one text, wherever its prompts are written.
  const stakingSrc = partsText(appSource, screenParts(appSource, 'Staking'));
  const receipt = "{aaResult.success === true ? tx('Included on-chain — succeeded.') : tx('Included on-chain.')}";
  check('the smart-account receipt line goes through the table in Send, Staking and Swap alike', [sendSrc, stakingSrc, read('src/screens/SwapScreen.tsx')].every((s) => s.includes(receipt)));
  const rowSinks = ['src/screens/SessionsScreen.tsx', 'src/screens/SwapScreen.tsx', 'src/screens/StakingViews.tsx'].filter((f) => !/\{localized?\(label\)\}/.test(read(f)));
  check('…the Sessions, Swap and Staking rows localize their label (an English entry is shown in the chosen language)', rowSinks.length === 0, rowSinks.join(', '));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …share texts are not migrated (they stay English); the device prompt titles are asked of the table (Staking approve, the Settings reveal)',
    stakingSrc.includes("requireLocalAuth(t('prompt.staking.approve', { amount: exact18(approval.amount), symbol: approval.symbol, contract: plan.contractLabel }))") &&
      readScreen(appSource, 'Settings', 'ScrollView').includes("requireLocalAuth(t('prompt.phrase.reveal'), { kind: 'phrase' })") &&
      readScreen(appSource, 'Settings', 'ScrollView').includes("Share.share({ message: text, title: 'Recovery records' })"));
  // Mutants (each must be caught by the checks above).
  const esMissing8 = { ...es };
  delete esMissing8['sessions.feeBudget.lowered'];
  caught8('item 8: a Spanish line missing for a migrated id', EN_IDS.some((id) => typeof esMissing8[id] !== 'string'));
  const enUnused8 = { ...en, 'swap.unusedLine': 'A swap sentence no screen shows.' };
  caught8('item 8: an unused id added to the table', unusedIds(enUnused8, SCANS).includes('swap.unusedLine'));
  const sendMutant = sendSrc.replace(receipt, "Included on-chain{aaResult.success === true ? ' — succeeded.' : '.'}");
  caught8('item 8: the old English-only receipt line in Send', ![sendMutant, stakingSrc].every((s) => s.includes(receipt)));
}

// ---------------------------------------------------------------------------
console.log('check-i18n: the third localisation pass (phase 23 item 8: Bridge, Multisig, the rest of Home)');
// ---------------------------------------------------------------------------
// The entries migrated in this pass are those the fixture records with
// "base": "6a1d2bb". Here: the ids, their Spanish draft, one exact English
// entry per screen, the sentences the wallet modules now build through the
// table (exact English), the texts for someone else kept English, and mutants
// of its own.
let THIRD_MUTANTS = 0;
let THIRD_CAUGHT = 0;
function caught3(name, wasCaught) {
  THIRD_MUTANTS += 1;
  if (wasCaught) THIRD_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
{
  const THIRD = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '6a1d2bb').map(([id]) => id));
  const AREAS3 = ['home.', 'bridge.', 'multisig.'];
  const all3 = [...THIRD, ...THIRD_PASS_NEW];
  check(`third pass: ${THIRD.length} ids migrated from 6a1d2bb plus ${THIRD_PASS_NEW.length} new, each from Home, Bridge or Multisig, each with a Spanish draft that differs from the id`,
    THIRD.length === 474 && all3.every((id) => AREAS3.some((a) => id.startsWith(a)) && typeof en[id] === 'string' && typeof es[id] === 'string' && es[id] !== id),
    all3.filter((id) => !AREAS3.some((a) => id.startsWith(a)) || typeof es[id] !== 'string').slice(0, 5).join(', '));
  const perScreen = Object.fromEntries(AREAS3.map((a) => [a, all3.filter((id) => id.startsWith(a)).length]));
  check(`…per screen: Home ${perScreen['home.']}, Bridge ${perScreen['bridge.']}, Multisig ${perScreen['multisig.']}`,
    perScreen['home.'] === 20 && perScreen['bridge.'] === 179 && perScreen['multisig.'] === 276);
  const EXACT3 = {
    'home.footer.multisig': '{name} is a multi-signature account: its operations are built on the Multisig screen and need its co-signers’ approvals. Balances come from the RPC endpoints in Settings; pull down to refresh. Activity and NFTs read this address from the indexers in Settings.',
    'bridge.mint.button': 'Mint on {destination}',
    'bridge.title': 'Bridge (test networks)',
    'multisig.cosigner.heading': 'Co-signer {n}',
    'multisig.cosigner.scanLabel': 'Co-signer {n}, Ethereum address',
  };
  check('…exact English for one entry of each screen (Home, Bridge, Multisig) and for the new spoken scan label',
    Object.entries(EXACT3).every(([id, v]) => en[id] === v), Object.entries(EXACT3).filter(([id, v]) => en[id] !== v).map(([id]) => id).join(', '));
  // Sentences a wallet module now builds through t(): the English before (from the 6a1d2bb modules, recorded here).
  const S1 = '0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F';
  const cfg = { signers: [{ address: S1, weight: 1 }, { address: '0x69F0000000000000000000000000000000007E8a', weight: 1 }, { address: '0xCCB4000000000000000000000000000000000107', weight: 1 }], threshold: 2 };
  check('watch-only.ts multisigFooterText, bridge.ts noRouteNote and bridgeAmountHint, multisig.ts multisigExposureLine: the English before, byte for byte',
    wo.multisigFooterText('Multisig 2 (2-of-3)') === 'Multisig 2 (2-of-3) is a multi-signature account: its operations are built on the Multisig screen and need its co-signers’ approvals. Balances come from the RPC endpoints in Settings; pull down to refresh. Activity and NFTs read this address from the indexers in Settings.' &&
      BR.noRouteNote('Ethereum Sepolia', 'OP Sepolia') === 'Does not serve Ethereum Sepolia → OP Sepolia in this wallet.' &&
      BR.bridgeAmountHint('usdc') === 'USDC has 6 decimal places; an amount with more is refused, not rounded.' &&
      MS.multisigExposureLine(cfg, S1) === 'Any 2 of the 3 signers together can send an operation — including the 2 co-signers without this phone; for messages the deployed validator needs only 1, so this account must never be used to sign logins, orders or token permits — the wallet refuses that.' &&
      delegationLabelSuffix({ kind: 'kernel-v3.3' }) === ' · upgraded (Kernel v3.3)' &&
      tokenSendFeeSentence('eip155:560048') === 'The network fee for a token send is normally paid in test ETH, not in the token.');
  check('…and in Spanish the same functions answer in Spanish, while the shape label, the display name and the call description (stored, shared) stay English', (() => {
    const enShape = MS.multisigShapeLabel(cfg);
    I.setActiveLanguage('es');
    try {
      return BR.noRouteNote('Ethereum Sepolia', 'OP Sepolia') === I.t('bridge.noRoute', { source: 'Ethereum Sepolia', destination: 'OP Sepolia' }) &&
        BR.noRouteNote('Ethereum Sepolia', 'OP Sepolia') !== en['bridge.noRoute'].replace('{source}', 'Ethereum Sepolia').replace('{destination}', 'OP Sepolia') &&
        MS.multisigShapeLabel(cfg) === enShape && enShape === '2-of-3';
    } finally {
      I.setActiveLanguage('en');
    }
  })());
  const bridgeSrc = read('src/screens/BridgeScreen.tsx');
  const receipt3 = "{aaResult.success === true ? tx('Included on-chain — succeeded.') : tx('Included on-chain.')}";
  check('the Bridge screen\'s smart-account receipt line is the shared one through the table (as in Send, Staking and Swap)', bridgeSrc.includes(receipt3));
  check('…the Bridge prompt titles stay English (a biometric prompt is the system\'s, read by the device)',
    !/requireLocalAuth\((?:t|tx|localize)\(/.test(bridgeSrc) && !/requireLocalAuth\((?:t|tx|localize)\(/.test(partsText(appSource, screenParts(appSource, 'Multisig'))));
  // Mutants (each must be caught by the checks above).
  const esMissing3 = { ...es };
  delete esMissing3['bridge.mint.button'];
  caught3('third pass: a Spanish line missing for a migrated id', all3.some((id) => typeof esMissing3[id] !== 'string'));
  const enUnused3 = { ...en, 'multisig.unusedLine': 'A multisig sentence no screen shows.' };
  caught3('third pass: an unused id added to the table', unusedIds(enUnused3, SCANS).includes('multisig.unusedLine'));
  caught3('third pass: the old English-only receipt line in Bridge', !bridgeSrc.replace(receipt3, "Included on-chain{aaResult.success === true ? ' — succeeded.' : '.'}").includes(receipt3));
  const msSrc3 = read('src/wallet/multisig.ts');
  const shapeMutant = msSrc3.replace(/(export function multisigShapeLabel\([^)]*\)[^{]*\{\n)/, "$1  void t('multisig.cosigner.heading', { n: 1 });\n");
  caught3('third pass: a share text (the shape label) built through the accessor', shapeMutant !== msSrc3 && !sharedTextsPlainFor(shapeMutant));
}
check(`third pass: at least four mutants of its own, all caught (${THIRD_CAUGHT} of ${THIRD_MUTANTS})`, THIRD_MUTANTS >= 4 && THIRD_CAUGHT === THIRD_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: the fourth localisation pass (phase 23 item 8: the sentences built inside the wallet modules)');
// ---------------------------------------------------------------------------
// The entries migrated in this pass are those the fixture records with
// "base": "a9998cc". Here: the ids per module, their Spanish draft, one exact
// English entry per module, the golden cases (each migrated function called
// with the arguments recorded in scripts/fixtures/i18n-fourth-pass-golden.json,
// first recorded from the a9998cc modules, requiring the English recorded
// there), the prompt titles and the stored summaries kept English, and mutants
// of its own.
let FOURTH_MUTANTS = 0;
let FOURTH_CAUGHT = 0;
function caught4(name, wasCaught) {
  FOURTH_MUTANTS += 1;
  if (wasCaught) FOURTH_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
const GOLDEN = JSON.parse(read('scripts/fixtures/i18n-fourth-pass-golden.json'));
const FOURTH_MODULE_FILES = ['wallet/token-gas.ts', 'wallet/aa.ts', 'wallet/send.ts', 'wallet/custom-networks.ts', 'wallet/phrase-protection-copy.ts', 'wallet/imported-keys.ts',
  'wallet/watch-only.ts', 'wallet/staking.ts', 'wallet/sessions.ts', 'wallet/subscriptions.ts', 'wallet/recurring.ts', 'wallet/dca.ts', 'wallet/pin-cost.ts', 'wallet/pin-native-scrypt.ts'];
const FOURTH_MODULES = Object.fromEntries(await Promise.all(FOURTH_MODULE_FILES.map(async (f) => [f, await import(`../src/${f}`)])));
{
  const FOURTH = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === 'a9998cc').map(([id]) => id));
  // Ids per module (the module whose sentences they are).
  const GROUPS = {
    'wallet/token-gas.ts': (id) => id.startsWith('tokenGas.'),
    'wallet/aa.ts': (id) => ['aa.maxAdjustment', 'settings.aa.bundlerVerified', 'settings.aa.bundlerVerifiedOld'].includes(id),
    'wallet/send.ts': (id) => id === 'send.maxAdjustment',
    'wallet/custom-networks.ts (incl. the Developer hint moved from SettingsScreen.tsx)': (id) => id.startsWith('settings.custom.') || id.startsWith('settings.dev.'),
    'config/evm-chain.ts customNetworkNote (built in custom-networks.ts)': (id) => id === 'settings.customNote' || id.startsWith('settings.customNote.'),
    'wallet/phrase-protection-copy.ts (and storage.ts\'s unreadable message)': (id) => id.startsWith('settings.protect.'),
    'wallet/imported-keys.ts and wallet/watch-only.ts': (id) => id.startsWith('accounts.'),
    'wallet/staking.ts': (id) => id.startsWith('staking.'),
    'wallet/sessions.ts and components/SessionGrantViews.tsx': (id) => id.startsWith('sessions.grant.') || id.startsWith('sessions.holder.'),
    'wallet/subscriptions.ts': (id) => id.startsWith('sessions.subscription.'),
    'wallet/recurring.ts': (id) => id.startsWith('sessions.recurring.'),
    'wallet/dca.ts': (id) => id.startsWith('dca.'),
    'wallet/pin-cost.ts and wallet/pin-native-scrypt.ts': (id) => id.startsWith('settings.pinCost.') || id.startsWith('settings.pinHash.'),
  };
  const EXPECTED = { 'wallet/token-gas.ts': 33, 'wallet/aa.ts': 3, 'wallet/send.ts': 1, 'wallet/custom-networks.ts (incl. the Developer hint moved from SettingsScreen.tsx)': 23,
    'config/evm-chain.ts customNetworkNote (built in custom-networks.ts)': 6, 'wallet/phrase-protection-copy.ts (and storage.ts\'s unreadable message)': 25,
    'wallet/imported-keys.ts and wallet/watch-only.ts': 9, 'wallet/staking.ts': 15, 'wallet/sessions.ts and components/SessionGrantViews.tsx': 32, 'wallet/subscriptions.ts': 3,
    'wallet/recurring.ts': 16, 'wallet/dca.ts': 11, 'wallet/pin-cost.ts and wallet/pin-native-scrypt.ts': 27 };
  const counts = Object.fromEntries(Object.entries(GROUPS).map(([g, f]) => [g, FOURTH.filter(f).length]));
  const ungrouped = FOURTH.filter((id) => !Object.values(GROUPS).some((f) => f(id)));
  check(`fourth pass: ${FOURTH.length} ids migrated from a9998cc, each in one module's group, each with a Spanish draft that differs from the id`,
    FOURTH.length === 204 && ungrouped.length === 0 && FOURTH.every((id) => typeof en[id] === 'string' && typeof es[id] === 'string' && es[id] !== id),
    [...ungrouped, ...FOURTH.filter((id) => typeof es[id] !== 'string')].slice(0, 5).join(', '));
  check(`…per module: ${Object.entries(counts).map(([g, n]) => `${g.split(' ')[0]} ${n}`).join(', ')}`,
    Object.entries(EXPECTED).every(([g, n]) => counts[g] === n), JSON.stringify(counts));
  const EXACT4 = {
    'tokenGas.circle.fee': 'Network fee paid in {symbol}: up to {max} {symbol}; the unused part is refunded in the same transaction; no ETH is needed for the fee.',
    'aa.maxAdjustment': "The amount was lowered from {requested} to {amount} because the network fee rose after you tapped Max. The amount plus the worst-case fee now fits the smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee.",
    'send.maxAdjustment': 'The amount was lowered from {requested} to {amount} because the network fee rose after you tapped Max. The amount plus the worst-case fee now equals your balance.',
    'settings.custom.blockTimeNone': 'Block time: not measured, so the warning about recently created contracts is not shown on this network (the rule for every network the wallet has no figure for).',
    'settings.customNote.noExplorer': 'No block explorer was given, so the wallet shows no explorer links here.',
    'settings.protect.imported.notBackedUp': 'The recovery phrase does not back up imported keys.',
    'accounts.stopWatching.message': '{name} ({address}) is removed from this wallet. Nothing secret is deleted, because the wallet never held a key for it, and nothing on-chain changes. You can watch it again at any time.',
    'accounts.backupHint.except': 'Every account here except the {kinds} ones comes from your one recovery phrase — backing up the phrase backs up all of those.',
    'staking.action.claim': 'Claim finished Lido withdrawals',
    'sessions.grant.perCall': 'The cap is per call, not a total: the session may repeat this call until it expires.',
    'sessions.subscription.finalTerms': 'Final terms: the first payment can be taken from {start}, then one more every {period} ({count} in total); nothing after {end}.',
    'sessions.recurring.review.keyCannotSign': 'The payment key cannot sign messages, logins or permits for your account.',
    'dca.market.router': 'Router: Uniswap SwapRouter02, {router}.',
    'settings.pinCost.total': 'Total time: {ms} ms (wall clock).',
    'settings.pinHash.checking': 'PIN hashing path: checking…',
  };
  check('…exact English for one entry of each module (token-gas, aa, send, custom networks, the custom-network note, phrase protection, imported keys, watch-only, the accounts\' backup hint, staking, sessions, subscriptions, recurring, DCA, the PIN measurement and its hashing path)',
    Object.entries(EXACT4).every(([id, v]) => en[id] === v), Object.entries(EXACT4).filter(([id, v]) => en[id] !== v).map(([id]) => id).join(', '));
  // The golden cases: the English recorded in i18n-fourth-pass-golden.json for every migrated function, branch by branch.
  check('the golden replay runs in UTC whatever the machine\'s zone (process.env.TZ pinned before any date is formatted; timestamp 0 labels as 1970-01-01), so the recorded dates hold on CI and on this Mac alike',
    process.env.TZ === 'UTC' && new Date(0).getFullYear() === 1970 && new Date(0).getDate() === 1
      && GOLDEN.cases.some((c) => c.module === 'wallet/phrase-protection-copy.ts' && c.fn === 'protectionDate' && goldenSer(c.args) === '[0]' && c.out === '1970-01-01'));
  const perModule = {};
  for (const c of GOLDEN.cases) perModule[c.module] = (perModule[c.module] ?? 0) + 1;
  const goldenBad = await goldenProblems(GOLDEN.cases, FOURTH_MODULES);
  check(`the golden cases (${GOLDEN.cases.length}, first recorded from the a9998cc modules): every migrated function gives exactly the English recorded in i18n-fourth-pass-golden.json — ${Object.entries(perModule).map(([m, n]) => `${m.replace(/^.*\//, '')} ${n}`).join(', ')}`,
    GOLDEN.base === 'a9998cc' && GOLDEN.cases.length >= 600 && FOURTH_MODULE_FILES.every((f) => perModule[f] > 0) && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  const goldenFns = new Set(GOLDEN.cases.map((c) => `${c.module} ${c.fn}`));
  const MIGRATED_FNS = ['wallet/token-gas.ts tokenGasConfirmLines', 'wallet/token-gas.ts tokenGasChargedLine', 'wallet/token-gas.ts tokenGasMaxAdjustmentSentence',
    'wallet/aa.ts aaMaxAdjustmentSentence', 'wallet/aa.ts bundlerVerifiedLine', 'wallet/send.ts maxAdjustmentSentence', 'wallet/custom-networks.ts blockTimeLine',
    'wallet/custom-networks.ts removalConfirmationText', 'wallet/custom-networks.ts describeRemoval', 'wallet/phrase-protection-copy.ts describeProtectionStatus',
    'wallet/imported-keys.ts accountsBackupHint', 'wallet/imported-keys.ts removeImportedMessage', 'wallet/watch-only.ts removeWatchOnlyMessage',
    'wallet/staking.ts stakingActionTitle', 'wallet/staking.ts stakingActionLabel', 'wallet/sessions.ts describeAllowedCall', 'wallet/sessions.ts describeGrantLimits',
    'wallet/subscriptions.ts subscriptionShortWindowWarning', 'wallet/subscriptions.ts subscriptionFinalDatesLine', 'wallet/recurring.ts recurringReview',
    'wallet/recurring.ts recurringShortWindowWarning', 'wallet/recurring.ts recurringFinalDatesLine', 'wallet/dca.ts dcaMarketLines', 'wallet/dca.ts dcaKeyOnlyLine',
    'wallet/dca.ts dcaReview', 'wallet/dca.ts dcaShortWindowWarning', 'wallet/dca.ts dcaFinalDatesLine', 'wallet/pin-cost.ts pinCostHint', 'wallet/pin-cost.ts pinCostRowText',
    'wallet/pin-cost.ts pinCostPlatformText', 'wallet/pin-cost.ts pinCostPlatformSpokenText', 'wallet/pin-cost.ts pinCostFailedText', 'wallet/pin-native-scrypt.ts pinHashPathLine'];
  check(`…the golden cases cover every migrated function (${MIGRATED_FNS.length})`, MIGRATED_FNS.every((f) => goldenFns.has(f)), MIGRATED_FNS.filter((f) => !goldenFns.has(f)).join(', '));
  // The functions whose English twin stays in place: the same English.
  const notes = [{ label: 'Linea Sepolia', testnet: true, custom: { explorerBase: 'https://sepolia.lineascan.build' } }, { label: 'Polygon PoS', testnet: false, custom: { explorerBase: null } }];
  check('custom-networks.ts: testNetworkTickNote() is TEST_NETWORK_TICK_NOTE, customNetworkNoteText is evm-chain.ts customNetworkNote (every branch), developerTestNetworkHint() is the old Settings constant',
    cnets.testNetworkTickNote() === cnets.TEST_NETWORK_TICK_NOTE &&
      notes.every((p) => [{}, { smartAccountRefusal: 'Refused.' }].every((o) => cnets.customNetworkNoteText(p, o) === EVMC.customNetworkNote(p, o))) &&
      cnets.developerTestNetworkHint() === oldDeveloperHint(EVM_TEST_PROFILES));
  // In Spanish the migrated functions answer in Spanish, with no placeholder left.
  const spanish = (() => {
    I.setActiveLanguage('es');
    try {
      const tgFix = { decimals: 6, symbol: 'USDC', maxTokenCharge: 60070n, tokenBalance: 1n, source: 'circle', nativeTokenPrice: 3000000000n, feeSpreadBips: 0n,
        paymaster: '0x31BE08D380A21fc740883c0BC434FcFc88740b58', estimationGasCeiling: 1n, paymasterVerificationGasLimit: 1n, paymasterPostOpGasLimit: 1n, additionalGasCharge: 1n };
      return [
        TGM.tokenGasConfirmLines(tgFix, { chainCaip2: 'eip155:84532', nativeSymbol: 'test ETH', maxFeePerGas: 1n }).feeSentence,
        cnets.blockTimeLine(12000), cnets.removalConfirmationText('Linea Sepolia', '59141', true), cnets.developerTestNetworkHint(),
        ppc.describeProtectionStatus({ phrase: 'protected', reason: null, detail: null, biometricsAvailable: true, protectedSince: 1791000000000, standardCopyPresent: false, sessionKeys: 'standard', policy: 'opt-in', canProtectNow: true,
          importedKeys: { total: 2, standard: 1, protected: 1, unreadable: 0, damaged: false } }).importedNote,
        ikeys.accountsBackupHint(true, { watchOnly: true, multisig: true }), STK.stakingActionLabel({ kind: 'wrap', amount: 10n ** 15n }, 'test ETH'),
        PCOST.pinCostRowText({ log2N: 16, status: 'skipped', reason: 'ceiling' }), PNS.pinHashPathLine(null),
      ];
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('…in Spanish they answer in Spanish ("Comisión de red pagada en USDC…", "Tiempo de bloque…", "¿Eliminar «Linea Sepolia»…"), with no {placeholder} left',
    spanish[0].startsWith('Comisión de red pagada en USDC') && spanish[1].startsWith('Tiempo de bloque') && spanish[2].startsWith('¿Eliminar «Linea Sepolia»') &&
      spanish[6] === 'Envolver 0.001 stETH en wstETH' && spanish.every((x) => typeof x === 'string' && !/\{[A-Za-z]+\}/.test(x)), spanish.find((x) => /\{[A-Za-z]+\}/.test(x)) ?? '');
  // The device prompt titles follow the app's language (stakingActionLabel and the prompt entries); what is stored or
  // shared stays English. stakingActionTitle still reads the English table.
  const stakingSrc4 = partsText(appSource, screenParts(appSource, 'Staking'));
  const promptsFollow = (src) =>
    src.includes('requireLocalAuth(stakingActionLabel(plan.action, symbol))') && src.includes("requireLocalAuth(t('prompt.staking.fromSmart', { action: stakingActionLabel(plan.action, symbol) }))") &&
    src.includes("requireLocalAuth(t('prompt.staking.approve', { amount: exact18(approval.amount), symbol: approval.symbol, contract: plan.contractLabel }))") && !/requireLocalAuth\([^)]*stakingActionTitle/.test(src);
  check('the staking prompt titles follow the app\'s language (stakingActionLabel and the prompt entries; stakingActionTitle still reads the English table)',
    promptsFollow(stakingSrc4) && (() => {
      I.setActiveLanguage('es');
      try {
        return STK.stakingActionTitle({ kind: 'claim' }, 'test ETH') === 'Claim finished Lido withdrawals' && STK.stakingActionLabel({ kind: 'claim' }, 'test ETH') === es['staking.action.claim'];
      } finally {
        I.setActiveLanguage('en');
      }
    })());
  const STORED_SUMMARIES = { 'src/wallet/subscriptions.ts': ['subscriptionSummary'], 'src/wallet/recurring.ts': ['recurringSummary'], 'src/wallet/dca.ts': ['dcaSummary'] };
  const summariesPlain = (sources) => Object.entries(STORED_SUMMARIES).every(([f, names]) => names.every((n) => fnBodyOf(sources[f], n) !== '' && !/\b(?:t|tx|localize)\(/.test(fnBodyOf(sources[f], n))));
  const summarySources = Object.fromEntries(Object.keys(STORED_SUMMARIES).map((f) => [f, read(f)]));
  check('…the one-line summaries the cards and records keep (subscription, recurring payment, recurring swap) are built without the accessor', summariesPlain(summarySources));
  const grantViews = read('src/components/SessionGrantViews.tsx');
  check('SessionGrantViews: the review\'s own lines through the table, the key holder through localize, the old JSX text gone',
    grantViews.includes("t('sessions.grant.onlyOne')") && grantViews.includes("t('sessions.grant.onlyMany', { count: grant.calls.length })") &&
      grantViews.includes("t('sessions.grant.keyHeldBy', { holder: localize(sessionKeyHolder) })") && grantViews.includes("t('sessions.grant.permissionId', { id: permissionId })") &&
      !grantViews.includes('The session may ONLY do the following ('));
  // Mutants (each must be caught by the checks above).
  const esMissing4 = { ...es };
  delete esMissing4['tokenGas.circle.fee'];
  caught4('fourth pass: a Spanish line missing for a migrated id', FOURTH.some((id) => typeof esMissing4[id] !== 'string'));
  const enUnused4 = { ...en, 'sessions.grant.unusedLine': 'A grant sentence no screen shows.' };
  caught4('fourth pass: an unused id added to the table', unusedIds(enUnused4, SCANS).includes('sessions.grant.unusedLine'));
  const driftedCase = GOLDEN.cases.find((c) => c.module === 'wallet/send.ts' && typeof c.out === 'string');
  caught4('fourth pass: a migrated function whose English differs from i18n-fourth-pass-golden.json (a golden case one character off)',
    (await goldenProblems([{ ...driftedCase, out: `${driftedCase.out}x` }], FOURTH_MODULES)).length === 1);
  caught4('fourth pass: a staking prompt title built through the English title (it would not follow the language)',
    !promptsFollow(stakingSrc4.replace('requireLocalAuth(stakingActionLabel(plan.action, symbol))', 'requireLocalAuth(stakingActionTitle(plan.action, symbol))')));
  caught4('fourth pass: a stored summary built through the accessor',
    !summariesPlain({ ...summarySources, 'src/wallet/recurring.ts': summarySources['src/wallet/recurring.ts'].replace(/(export function recurringSummary\([^)]*\)[^{]*\{\n)/, "$1  void t('dca.market.router', { router: 'x' });\n") }));
}
check(`fourth pass: at least four mutants of its own, all caught (${FOURTH_CAUGHT} of ${FOURTH_MUTANTS})`, FOURTH_MUTANTS >= 4 && FOURTH_CAUGHT === FOURTH_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: the fifth localisation pass (phase 23 item 8: the Settings endpoint tag and its fallback note)');
// ---------------------------------------------------------------------------
// The fourth pass left config/endpoint-probe.ts describeDefaultChoice and
// describeDefaultFallbackNote, and Settings' endpoint tag, in English while
// the log-window fix owned that file. Their entries are those the fixture
// records with "base": "337c60c". Here: the ids, their Spanish draft, exact
// English, the call sites, hosts passing through untouched, and mutants of its
// own.
let FIFTH_MUTANTS = 0;
let FIFTH_CAUGHT = 0;
function caught5(name, wasCaught) {
  FIFTH_MUTANTS += 1;
  if (wasCaught) FIFTH_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
const GOLDEN5 = JSON.parse(read('scripts/fixtures/i18n-fifth-pass-golden.json'));
const FIFTH_MODULES = { 'config/endpoint-probe.ts': EP };
const FIFTH_IDS = ['settings.endpoint.tag.default', 'settings.endpoint.tag.custom', 'settings.endpoint.tag.choice', 'settings.endpoint.tag.choiceBehind',
  'settings.endpoint.fallback.allStale', 'settings.endpoint.fallback.noneAnswered', 'settings.endpoint.fallback.primaryStale', 'settings.endpoint.fallback.primaryUnreachable'];
/** A template's English as a whole-string pattern, each placeholder any text. */
const templatePattern = (text) => new RegExp(`^${text.split(/\{[A-Za-z][A-Za-z0-9]*\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+?')}$`);
{
  const FIFTH = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '337c60c').map(([id]) => id));
  check(`fifth pass: ${FIFTH.length} ids migrated from 337c60c (2 literals, 4 templates, 2 composites), exactly the endpoint tag and fallback-note ids, each with a Spanish draft that differs from the English`,
    FIFTH.length === 8 && FIFTH_IDS.every((id) => FIFTH.includes(id)) &&
      FIFTH_IDS.filter((id) => FIXTURE.literal[id]).length === 2 && FIFTH_IDS.filter((id) => FIXTURE.template[id]).length === 4 && FIFTH_IDS.filter((id) => FIXTURE.composite[id]).length === 2 &&
      FIFTH.every((id) => typeof en[id] === 'string' && typeof es[id] === 'string' && es[id] !== id && es[id] !== en[id]),
    FIFTH.filter((id) => typeof es[id] !== 'string').join(', '));
  const EXACT5 = {
    'settings.endpoint.tag.default': 'default',
    'settings.endpoint.tag.custom': 'custom',
    'settings.endpoint.tag.choiceBehind': 'default ({index} of {total}: {host}, behind the chain)',
    'settings.endpoint.fallback.primaryStale': 'The primary default ({primary}) is behind the chain right now (its newest block is older than expected), so a fallback default is in use. The primary is tried again on the next app launch or whenever the fallback fails.',
  };
  check('…exact English for the two tag literals, the stale tag and the primary-stale note',
    Object.entries(EXACT5).every(([id, v]) => en[id] === v), Object.entries(EXACT5).filter(([id, v]) => en[id] !== v).map(([id]) => id).join(', '));
  // The golden cases: the English recorded in i18n-fifth-pass-golden.json for both functions, branch by branch.
  const goldenBad = await goldenProblems(GOLDEN5.cases, FIFTH_MODULES);
  const fns = new Set(GOLDEN5.cases.map((c) => c.fn));
  check(`the golden cases (${GOLDEN5.cases.length}, first recorded from the 337c60c module): describeDefaultChoice and describeDefaultFallbackNote give exactly the English recorded in i18n-fifth-pass-golden.json`,
    GOLDEN5.base === '337c60c' && GOLDEN5.cases.length >= 60 && GOLDEN5.cases.every((c) => c.module === 'config/endpoint-probe.ts') &&
      fns.has('describeDefaultChoice') && fns.has('describeDefaultFallbackNote') && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  // Every branch is among the cases: each id endpoint-probe.ts builds matches some recorded output, and the note's null answer is there too.
  const outs = GOLDEN5.cases.map((c) => c.out);
  const probeIds = FIFTH_IDS.filter((id) => id !== 'settings.endpoint.tag.custom');
  const uncovered = probeIds.filter((id) => !outs.some((o) => typeof o === 'string' && templatePattern(en[id]).test(o)));
  check(`…the golden cases cover every branch: the plain "default", both tags, the four notes (${probeIds.length}) and the note's null answer`,
    uncovered.length === 0 && GOLDEN5.cases.some((c) => c.fn === 'describeDefaultFallbackNote' && c.out === null), uncovered.join(', '));
  check('…hosts pass through untouched (a host with braces and "$&" in it reads back exactly; a non-http URL is shown whole)',
    GOLDEN5.cases.some((c) => typeof c.out === 'string' && c.out.includes('{host}.example')) &&
      EP.describeDefaultChoice({ url: 'https://{host}.example/$&', index: 0, total: 1, healthy: true, primaryUnreachable: false }) === 'default (1 of 1: {host}.example)' &&
      EP.describeDefaultFallbackNote({ url: 'x', index: 1, total: 2, healthy: true, primaryUnreachable: true }, ['wss://a.example/$1']) ===
        'The primary default (wss://a.example/$1) is unreachable right now, so a fallback default is in use. The primary is tried again on the next app launch or whenever the fallback fails.');
  // The call sites: the two functions build no English of their own; Settings' tag goes through the table.
  const probeSrc = read('src/config/endpoint-probe.ts');
  const fnPlain = (src) => ['describeDefaultChoice', 'describeDefaultFallbackNote'].every((n) => {
    const body = fnBodyOf(src, n);
    return body !== '' && !/'default'|behind the chain|None of the|The primary default|fallback default/.test(body) && /\bt\('settings\.endpoint\./.test(body);
  });
  check('endpoint-probe.ts: describeDefaultChoice and describeDefaultFallbackNote build their text only through t() (no English left in their bodies)', fnPlain(probeSrc));
  const settingsSrc5 = readScreen(appSource, 'Settings', 'ScrollView');
  const TAG_LINE = "const tag = isOverride ? t('settings.endpoint.tag.custom') : defaultChoice ? describeDefaultChoice(defaultChoice) : t('settings.endpoint.tag.default');";
  const tagThroughTable = (src) => src.includes(TAG_LINE) && !/isOverride \? 'custom'/.test(src);
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: SettingsScreen: the endpoint tag goes through the table (custom, the chosen default, plain default), the old English-only line gone', tagThroughTable(settingsSrc5));
  // In Spanish they answer in Spanish, hosts and numbers unchanged, no placeholder left.
  const spanish5 = (() => {
    I.setActiveLanguage('es');
    try {
      return [
        EP.describeDefaultChoice({ url: 'https://0xrpc.io/sep', index: 2, total: 4, healthy: false, primaryUnreachable: true, stale: true }),
        EP.describeDefaultChoice({ url: null, index: -1, total: 0, healthy: false, primaryUnreachable: false }),
        EP.describeDefaultFallbackNote({ url: 'https://0xrpc.io/sep', index: 2, total: 4, healthy: false, primaryUnreachable: true, stale: true }, ['https://ethereum-sepolia-rpc.publicnode.com']),
        EP.describeDefaultFallbackNote({ url: 'https://b.example', index: 1, total: 2, healthy: true, primaryUnreachable: true, primaryFailureKind: 'stale' }, ['https://a.example']),
        I.t('settings.endpoint.tag.custom'),
      ];
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('…in Spanish they answer in Spanish ("predeterminado (3 de 4: 0xrpc.io, por detrás de la cadena)", "Ninguno de los 4 puntos de conexión…", "personalizado"), hosts and numbers unchanged, with no {placeholder} left',
    spanish5[0] === 'predeterminado (3 de 4: 0xrpc.io, por detrás de la cadena)' && spanish5[1] === 'predeterminado' &&
      spanish5[2].startsWith('Ninguno de los 4 puntos de conexión') && spanish5[2].includes('(0xrpc.io)') && spanish5[3].includes('(a.example)') && spanish5[4] === 'personalizado' &&
      spanish5.every((x) => typeof x === 'string' && !/\{[A-Za-z]+\}/.test(x)), spanish5.join(' | '));
  // Mutants (each must be caught by the checks above).
  const esMissing5 = { ...es };
  delete esMissing5['settings.endpoint.fallback.noneAnswered'];
  caught5('fifth pass: a Spanish line missing for a migrated id', FIFTH_IDS.some((id) => typeof esMissing5[id] !== 'string'));
  const drifted5 = GOLDEN5.cases.find((c) => c.fn === 'describeDefaultFallbackNote' && typeof c.out === 'string');
  caught5('fifth pass: a function whose English differs from i18n-fifth-pass-golden.json (a golden case one character off)',
    (await goldenProblems([{ ...drifted5, out: `${drifted5.out}x` }], FIFTH_MODULES)).length === 1);
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  caught5('wiring: fifth pass: the old English-only tag line restored in Settings',
    !tagThroughTable(settingsSrc5.replace(TAG_LINE, "const tag = isOverride ? 'custom' : defaultChoice ? describeDefaultChoice(defaultChoice) : 'default';")));
  caught5('fifth pass: the old stale-tag literal restored in describeDefaultChoice',
    !fnPlain(probeSrc.replace("return t('settings.endpoint.tag.default');", "return 'default';")));
  const enUnused5 = { ...en, 'settings.endpoint.tag.unused': 'an endpoint tag no screen shows' };
  caught5('fifth pass: an unused id added to the table', unusedIds(enUnused5, SCANS).includes('settings.endpoint.tag.unused'));
}
check(`fifth pass: at least four mutants of its own, all caught (${FIFTH_CAUGHT} of ${FIFTH_MUTANTS})`, FIFTH_MUTANTS >= 4 && FIFTH_CAUGHT === FIFTH_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: phase 23 item 8, the hygiene slice — the wallet\'s own period words (wallet/period-text.ts)');
// ---------------------------------------------------------------------------
let PERIOD_MUTANTS = 0;
let PERIOD_CAUGHT = 0;
function caughtP(name, wasCaught) {
  PERIOD_MUTANTS += 1;
  if (wasCaught) PERIOD_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
{
  const { describePeriod } = await import('@shiba-wallet/chains-evm');
  const PT = await import('../src/wallet/period-text.ts');
  const REC = await import('../src/wallet/recurring.ts');
  const SUB = await import('../src/wallet/subscriptions.ts');
  const WANT_EN = { 'period.second': '{count} second', 'period.seconds': '{count} seconds', 'period.minute': '{count} minute', 'period.minutes': '{count} minutes',
    'period.hour': '{count} hour', 'period.hours': '{count} hours', 'period.day': '{count} day', 'period.days': '{count} days' };
  const WANT_ES = { 'period.second': '{count} segundo', 'period.seconds': '{count} segundos', 'period.minute': '{count} minuto', 'period.minutes': '{count} minutos',
    'period.hour': '{count} hora', 'period.hours': '{count} horas', 'period.day': '{count} día', 'period.days': '{count} días' };
  check('the eight period ids, English and Spanish (exact)', PERIOD_NEW.every((id) => en[id] === WANT_EN[id] && es[id] === WANT_ES[id]));
  // Golden equality with the engine: every period the forms offer (the
  // presets, the custom minutes / hours / days from 1 up to 365 days, the
  // 60-second test minimum) and every total and remaining time the
  // short-window warnings print (any whole second below 2 hours), plus the
  // edges (0, 1, a non-whole number).
  const periods = new Set([0, 1, 59.5, 120, 3600, 86400, 7 * 86400, 30 * 86400, 365 * 86400, ...SUB.SUBSCRIPTION_PERIOD_PRESETS.map((x) => x.seconds)]);
  for (let s2 = 1; s2 <= 7200; s2 += 1) periods.add(s2);
  for (const u of SUB.SUBSCRIPTION_PERIOD_UNITS) for (let n = 1; n * u.seconds <= SUB.SUBSCRIPTION_MAX_PERIOD_SECONDS; n += 1) periods.add(n * u.seconds);
  const englishDiffs = [...periods].filter((x) => PT.periodText(x) !== describePeriod(x));
  check(`in English periodText equals the engine's describePeriod for every period the forms offer and every total the warnings print (${periods.size} periods)`,
    periods.size > 500_000 && englishDiffs.length === 0, englishDiffs.slice(0, 3).join(', '));
  const spanish = (() => {
    I.setActiveLanguage('es');
    try {
      return {
        one: [1, 60, 3600, 86400].map((x) => PT.periodText(x)),
        many: [2, 120, 7200, 7 * 86400].map((x) => PT.periodText(x)),
        recShort: REC.recurringShortWindowWarning({ startAt: 1_800_000_000, validUntil: 1_800_000_000 + 3 * 120, periodSeconds: 120 }),
        subShort: SUB.subscriptionShortWindowWarning({ startAt: 1_800_000_000, validUntil: 1_800_000_000 + 2 * 120, periodSeconds: 120 }),
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('…in Spanish the period is Spanish ("1 segundo", "2 minutos", "7 días"), never the engine\'s English',
    JSON.stringify(spanish.one) === JSON.stringify(['1 segundo', '1 minuto', '1 hora', '1 día']) &&
      JSON.stringify(spanish.many) === JSON.stringify(['2 segundos', '2 minutos', '2 horas', '7 días']), JSON.stringify(spanish));
  check('…the Spanish short-window warnings carry Spanish periods ("cada 2 minutos"), no English unit and no {placeholder}',
    typeof spanish.recShort === 'string' && spanish.recShort.includes('cada 2 minutos') && typeof spanish.subShort === 'string' && spanish.subShort.includes('cada 2 minutos') &&
      ![spanish.recShort, spanish.subShort].some((x) => /\b(minutes?|hours?|days?|seconds?)\b|\{[A-Za-z]+\}/.test(x)), `${spanish.recShort} | ${spanish.subShort}`);
  // Source: the table sentences use periodText; the stored one-line
  // summaries and the engine keep describePeriod (English by rule).
  const PERIOD_SITES = {
    'src/wallet/recurring.ts': ['recurringReview', 'recurringShortWindowWarning', 'recurringFinalDatesLine'],
    'src/wallet/dca.ts': ['dcaShortWindowWarning', 'dcaFinalDatesLine'],
    'src/wallet/subscriptions.ts': ['subscriptionShortWindowWarning', 'subscriptionFinalDatesLine'],
  };
  const SUMMARY_SITES = { 'src/wallet/recurring.ts': ['recurringSummary'], 'src/wallet/dca.ts': ['dcaSummary'], 'src/wallet/subscriptions.ts': ['subscriptionSummary'] };
  const periodSites = (sources) =>
    Object.entries(PERIOD_SITES).every(([f, names]) => names.every((n) => { const b = fnBodyOf(sources[f], n); return b !== '' && b.includes('periodText(') && !b.includes('describePeriod('); })) &&
      Object.entries(SUMMARY_SITES).every(([f, names]) => names.every((n) => { const b = fnBodyOf(sources[f], n); return b !== '' && b.includes('describePeriod(') && !b.includes('periodText('); }));
  const periodSources = Object.fromEntries(Object.keys(PERIOD_SITES).map((f) => [f, read(f)]));
  check('…the seven table sentences build their periods with periodText; the three stored one-line summaries keep the engine\'s describePeriod', periodSites(periodSources));
  // Mutants.
  caughtP('the old engine period restored in recurringFinalDatesLine',
    !periodSites({ ...periodSources, 'src/wallet/recurring.ts': periodSources['src/wallet/recurring.ts'].replace('    period: periodText(sub.periodSeconds),\n    count,\n    end: formatUtc(recurringEndOf(sub)),', '    period: describePeriod(sub.periodSeconds),\n    count,\n    end: formatUtc(recurringEndOf(sub)),') }));
  caughtP('a stored summary built with the translated period',
    !periodSites({ ...periodSources, 'src/wallet/dca.ts': periodSources['src/wallet/dca.ts'].replace('`${describePeriod(terms.periodSeconds)} (at least', '`${periodText(terms.periodSeconds)} (at least') }));
  caughtP('a Spanish period line missing', PERIOD_NEW.some((id) => typeof ({ ...es, 'period.days': undefined })[id] !== 'string'));
  caughtP('an English period word that differs from the engine ("{count} mins")',
    [120, 300].some((x) => I.fill('{count} mins', { count: x / 60 }) !== describePeriod(x)));
}
check(`hygiene slice: at least four mutants of its own, all caught (${PERIOD_CAUGHT} of ${PERIOD_MUTANTS})`, PERIOD_MUTANTS >= 4 && PERIOD_CAUGHT === PERIOD_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: phase 28 item 5 — the Spanish gaps of passes p27-emu1 / p27-emu2 and the p28-emu1 fixes');
// ---------------------------------------------------------------------------
// The spending limits (both halves, the window chips, the over-limit sentences and alerts), the cancel alert, the
// balance-change preview's and the risk card's headings, the Solana devnet card and switch, the Solana token send's
// app-built sentences, the coin-address placeholders and the ENS renewal's risk line: the 131 entries the fixture
// records with "base": "df6926b".
let SIXTH_MUTANTS = 0;
let SIXTH_CAUGHT = 0;
function caught6(name, wasCaught) {
  SIXTH_MUTANTS += 1;
  if (wasCaught) SIXTH_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
// One Spanish entry may equal its English: "Mint", the Solana term the Spanish screens keep.
const SIXTH_SAME_IN_SPANISH = ['spl.row.mint'];
const GOLDEN6 = JSON.parse(read('scripts/fixtures/i18n-sixth-pass-golden.json'));
const SIXTH_MODULES = { 'wallet/spending-policy.ts': SPP, 'wallet/simulation.ts': SIMM, 'wallet/spl-tokens.ts': SPLT, 'wallet/risk.ts': RISKM, 'wallet/ens-names.ts': ENSN };
{
  const SIXTH = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === 'df6926b').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => SIXTH.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (x.match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const sixthDraftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && ph(sp[id]) === ph(e[id]) && (sp[id] !== e[id] || SIXTH_SAME_IN_SPANISH.includes(id));
  check(`phase 28 item 5: ${SIXTH.length} ids migrated from df6926b (86 literals, 33 templates, 12 composites), each with a Spanish draft keeping the placeholders`,
    SIXTH.length === 131 && kinds.join() === '86,33,12' && SIXTH.every((id) => sixthDraftOk(en, es, id)),
    SIXTH.filter((id) => !sixthDraftOk(en, es, id)).join(', '));
  check('…and the one new line (bridge.mint.recipientOther) with a Spanish draft keeping its placeholders',
    P28_FIX_NEW.every((id) => typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id])));
  const enSrc6 = read('src/i18n/en.ts');
  const esSrc6 = read('src/i18n/es.ts');
  const block6 = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN phase 28 item 5 and the p28-emu1 fixes');
    const e = src.lastIndexOf('// ---- END phase 28 item 5 and the p28-emu1 fixes ----');
    return b > 0 && e > b && [...SIXTH, ...P28_FIX_NEW].every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('…all 132 in one delimited block at the end of each table', block6(enSrc6) && block6(esSrc6));
  // The golden cases: the English recorded in i18n-sixth-pass-golden.json for every module-built sentence, call by call.
  const goldenBad = await goldenProblems(GOLDEN6.cases, SIXTH_MODULES);
  const fns6 = new Set(GOLDEN6.cases.map((c) => `${c.module} ${c.fn}`));
  check(`the golden cases (${GOLDEN6.cases.length}, first recorded from the df6926b modules): 22 functions give exactly the English recorded in i18n-sixth-pass-golden.json`,
    GOLDEN6.base === 'df6926b' && GOLDEN6.cases.length >= 80 && fns6.size === 22 && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  // The window words: the limits' window follows the wallet's period words (24 hours stays 24 hours), so a Spanish
  // screen no longer mixes "1 hour" into a Spanish sentence (pass p27-emu1).
  const spanish6 = (() => {
    I.setActiveLanguage('es');
    try {
      return {
        hour: SPP.windowLabel(3600),
        day: SPP.windowLabel(86400),
        week: SPP.windowLabel(7 * 86400),
        hint: I.t('spendingSol.windowHint', { window: SPP.windowLabel(3600) }),
        alert: SPP.spendingBlockAlertText({ status: 'blocked', overrideAllowed: false, title: null, message: 'x' }),
        alertOverride: SPP.spendingBlockAlertText({ status: 'blocked', overrideAllowed: true, title: null, message: 'x' }),
        cancelled: I.t('auth.cancelled'),
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('…in Spanish the window is Spanish ("1 hora", "24 horas", "7 días") and the window hint has no English unit left',
    spanish6.hour === '1 hora' && spanish6.day === '24 horas' && spanish6.week === '7 días' &&
      spanish6.hint === 'El intervalo es móvil: un envío cuenta durante 1 hora después de enviarse.' && !/\b(hours?|days?|minutes?)\b/.test(spanish6.hint), JSON.stringify(spanish6));
  check('…in English the window keeps the old words ("1 hour", "24 hours", "7 days", "30 days")',
    SPP.windowLabel(3600) === '1 hour' && SPP.windowLabel(86400) === '24 hours' && SPP.windowLabel(7 * 86400) === '7 days' && SPP.windowLabel(30 * 86400) === '30 days' &&
      PTX.spendingWindowText(86400) === '24 hours' && PTX.spendingWindowText(90) === '90 seconds');
  check('…a hard spending refusal ends "Nothing was signed." (Spanish: "No se firmó nada."), and one that offers Send anyway does not',
    SPP.spendingBlockAlertText({ status: 'blocked', overrideAllowed: false, title: null, message: 'x' }).message === 'x\n\nNothing was signed.' &&
      SPP.spendingBlockAlertText({ status: 'blocked', overrideAllowed: true, title: null, message: 'x' }).message === 'x' &&
      spanish6.alert.message === 'x\n\nNo se firmó nada.' && spanish6.alertOverride.message === 'x' && spanish6.alert.title === es['limits.blockTitle'] &&
      spanish6.cancelled === es['auth.cancelled'] && en['auth.cancelled'] === 'Authentication cancelled.');
  // Source: the chips of both halves of Spending limits use windowLabel; the module builds its window with the
  // wallet's period words; the devnet switch's label is the table's; the alert goes through spendingBlockAlertText.
  const spSrc = read('src/wallet/spending-policy.ts');
  const limitsSrc = read('src/screens/SpendingLimitsScreen.tsx');
  // The blocked alert is raised by the gate in wallet/spending-gate.ts (SpendingPolicyViews.tsx re-exports it).
  const viewsSrc = read('src/wallet/spending-gate.ts');
  const settingsSrc6 = readScreen(appSource, 'Settings', 'ScrollView');
  const windowThroughPeriod = (src) => { const b = fnBodyOf(src, 'windowLabel'); return b.includes('spendingWindowText(') && !/'hour'|'day'|' hours'|' days'/.test(b); };
  check('spending-policy.ts: windowLabel builds its words with period-text.ts (no English left in its body)', windowThroughPeriod(spSrc));
  check('SpendingLimitsScreen: the custom-window caption and the window chips go through the table',
    limitsSrc.includes("t('limits.customLength', { unit: localize(customUnit) })") && !limitsSrc.includes('`Custom window length in ${customUnit}`'));
  const alertThroughText = (src) => src.includes('spendingBlockAlertText(') && !/Alert\.alert\(check\.title/.test(src);
  check('SpendingPolicyViews: the blocked alert takes its title and message from spendingBlockAlertText', alertThroughText(viewsSrc));
  // Both the visible text and the switch's spoken label come from the table; the English is never in the screen.
  const devnetThroughTable = (src) => src.split("t('settings.solanaDevnet.label')").length - 1 === 2 && !src.includes('Use Solana devnet');
  check('SettingsScreen: the Solana devnet switch\'s label and notes come from the table', devnetThroughTable(settingsSrc6) &&
    settingsSrc6.includes("t('settings.solanaDevnet.onNote')") && settingsSrc6.includes("t('settings.solanaDevnet.offNote')"));
  // Mutants.
  const esMissing6 = { ...es };
  delete esMissing6['limits.summary'];
  caught6('phase 28 item 5: a Spanish line missing for a migrated id', SIXTH.some((id) => typeof esMissing6[id] !== 'string'));
  const drifted6 = GOLDEN6.cases.find((c) => c.fn === 'policySummary');
  caught6('phase 28 item 5: a module whose English differs from i18n-sixth-pass-golden.json (a golden case one character off)',
    (await goldenProblems([{ ...drifted6, out: `${drifted6.out}x` }], SIXTH_MODULES)).length === 1);
  const someTemplate6 = SIXTH.find((id) => ph(en[id]) !== '');
  caught6('phase 28 item 5: a Spanish template that dropped its placeholder', !SIXTH.every((id) => sixthDraftOk(en, { ...es, [someTemplate6]: es[someTemplate6].replace(/\{[A-Za-z][A-Za-z0-9]*\}/, '') }, id)));
  caught6('phase 28 item 5: a Spanish draft left as the English text (the over-limit preview)',
    !SIXTH.every((id) => sixthDraftOk(en, { ...es, 'limits.preview.askAnyway': en['limits.preview.askAnyway'] }, id)));
  caught6('phase 28 item 5: the old English-only windowLabel restored',
    !windowThroughPeriod(spSrc.replace(/export function windowLabel\(seconds: number\): string \{[\s\S]*?\n\}/, "export function windowLabel(seconds: number): string {\n  return `${seconds / 3600} hours`;\n}")));
  caught6('phase 28 item 5: the blocked alert built from check.title again (no "Nothing was signed.")',
    !alertThroughText(viewsSrc.replace('spendingBlockAlertText(', 'Alert.alert(check.title ?? X, check.message ?? Y); void (')));
  caught6('phase 28 item 5: the devnet switch\'s English label restored', !devnetThroughTable(settingsSrc6.replace("t('settings.solanaDevnet.label')", "'Use Solana devnet'")));
}
check(`phase 28 item 5: at least five mutants of its own, all caught (${SIXTH_CAUGHT} of ${SIXTH_MUTANTS})`, SIXTH_MUTANTS >= 5 && SIXTH_CAUGHT === SIXTH_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: pass p28-emu2 — the stand-in sentence and the English left on Spanish screens');
// ---------------------------------------------------------------------------
// Settings → Tokens' fee sentence and the Tokens screen's "Find my tokens" / "Search again", the Spending limits chip
// of the network's coin, the saved-contact label and Home's account-switcher label: the 10 entries the fixture records
// with "base": "41b489d"; and the one new sentence shown after a send whose gas limits came from the estimate checked
// before approval.
let SEVENTH_MUTANTS = 0;
let SEVENTH_CAUGHT = 0;
function caught7(name, wasCaught) {
  SEVENTH_MUTANTS += 1;
  if (wasCaught) SEVENTH_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
const GOLDEN7 = JSON.parse(read('scripts/fixtures/i18n-seventh-pass-golden.json'));
const SEVENTH_MODULES = { 'wallet/token-gas.ts': TGM, 'wallet/spending-policy.ts': SPP, 'wallet/accounts.ts': ACC };
{
  const SEVENTH = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '41b489d').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => SEVENTH.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (x.match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOkIn = (e, sp) => (id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  const draftOk = draftOkIn(en, es);
  check(`pass p28-emu2: ${SEVENTH.length} ids migrated from 41b489d (3 literals, 1 template, 6 composites), each with a Spanish draft keeping the placeholders`,
    SEVENTH.length === 10 && kinds.join() === '3,1,6' && SEVENTH.every(draftOk), SEVENTH.filter((id) => !draftOk(id)).join(', '));
  check('…and the one new line (aa.gasStandIn.sent) with a Spanish draft',
    P28_EMU2_NEW.every(draftOk));
  const enSrc7 = read('src/i18n/en.ts');
  const esSrc7 = read('src/i18n/es.ts');
  const block7 = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN pass p28-emu2 fixes');
    const e = src.lastIndexOf('// ---- END pass p28-emu2 fixes ----');
    return b > 0 && e > b && [...SEVENTH, ...P28_EMU2_NEW].every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('…all 11 in one delimited block at the end of each table', block7(enSrc7) && block7(esSrc7));
  check('the stand-in sentence, English and Spanish exact: calm, says the send-time estimate was unusable, that the estimate checked before approval was used, and that nothing else changed',
    en['aa.gasStandIn.sent'] === 'The bundler’s gas estimate at send time was unusable, so the estimate checked before you approved was used for this operation’s gas limits. Nothing else changed.' &&
      es['aa.gasStandIn.sent'] === 'La estimación de gas del bundler en el momento del envío no se podía usar, así que para los límites de gas de esta operación se usó la estimación comprobada antes de tu aprobación. No cambió nada más.' &&
      aa.aaGasStandInSentence() === en['aa.gasStandIn.sent']);
  // The golden cases: the English recorded in i18n-seventh-pass-golden.json for every migrated function, call by call.
  const goldenBad = await goldenProblems(GOLDEN7.cases, SEVENTH_MODULES);
  const fns7 = new Set(GOLDEN7.cases.map((c) => `${c.module} ${c.fn}`));
  check(`the golden cases (${GOLDEN7.cases.length}, first recorded from the 41b489d modules and the old switcher template): 3 functions give exactly the English recorded in i18n-seventh-pass-golden.json`,
    GOLDEN7.base === '41b489d' && GOLDEN7.cases.length === 12 && fns7.size === 3 && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  // In Spanish: no English left in these lines; the unit symbol ("test ETH") stays as given.
  const spanish7 = (() => {
    I.setActiveLanguage('es');
    try {
      return {
        fee: TGM.settingsTokensFeeSentence(),
        chip: SPP.spendingTokenOptions('eip155:11155111', 'test ETH', [])[0].label,
        switcher: ACC.accountSwitcherLabel({ name: 'Account 1', watchOnly: false, multisig: false }),
        switcherWatch: ACC.accountSwitcherLabel({ name: 'Cuenta vigilada', watchOnly: true, multisig: false }),
        standIn: aa.aaGasStandInSentence(),
        perNetwork: I.t('settings.tokens.perNetwork', { network: 'Ethereum Sepolia' }),
        find: I.localizeIn('es', 'Find my tokens'),
        again: I.localizeIn('es', 'Search again'),
        saved: I.t('contacts.saved'),
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('…in Spanish: the Tokens fee sentence is Spanish with "y" joining the networks, the coin chip keeps "test ETH", the switcher label and the stand-in sentence are Spanish',
    spanish7.fee === 'La comisión de red de un envío de tokens se paga normalmente en ETH (ETH de prueba en las redes de prueba), no en el token; en Ethereum Sepolia, Base Sepolia y Arbitrum Sepolia, un envío desde la cuenta inteligente puede pagarla en USDC cuando la pantalla Enviar ofrece esa opción.' &&
      spanish7.chip === 'test ETH (moneda de la red)' && spanish7.switcher === 'Cuenta activa: Account 1. Cambiar de cuenta' &&
      spanish7.switcherWatch === 'Cuenta activa: Cuenta vigilada, de solo lectura, sin clave en esta billetera. Cambiar de cuenta' &&
      spanish7.standIn === es['aa.gasStandIn.sent'] && spanish7.saved === 'Contacto guardado' &&
      !/network fee|token send| and |network coin|Active account|Switch account/.test(`${spanish7.fee} ${spanish7.chip} ${spanish7.switcher} ${spanish7.switcherWatch}`), JSON.stringify(spanish7));
  check('…the Settings → Tokens hint names the Tokens screen\'s button by its Spanish label, which that button and section title now show ("Buscar mis tokens", "Buscar de nuevo")',
    spanish7.find === 'Buscar mis tokens' && spanish7.again === 'Buscar de nuevo' && spanish7.perNetwork.includes(`“${spanish7.find}”`) && !spanish7.perNetwork.includes('Find my tokens'));
  check('…in English the chip is "test ETH (network coin)" and the switcher label "Active account: Account 1. Switch account" (exact)',
    SPP.spendingTokenOptions('eip155:11155111', 'test ETH', [])[0].label === 'test ETH (network coin)' &&
      ACC.accountSwitcherLabel({ name: 'Account 1' }) === 'Active account: Account 1. Switch account');
  // Source: every call site goes through the table; no English literal of these lines is left in the components.
  const contactsSrc = read('src/components/Contacts.tsx');
  const switcherSrc = read('src/components/AccountSwitcher.tsx');
  const tokensSrc = read('src/screens/TokensScreen.tsx');
  const tokenGasSrc = read('src/wallet/token-gas.ts');
  const spendSrc7 = read('src/wallet/spending-policy.ts');
  const contactsOk = (src) => src.split("t('contacts.saved')").length - 1 === 2 && !src.includes('Saved contact') && src.includes('const { t } = useI18n();');
  const switcherOk = (src) => src.includes('accessibilityLabel={accountSwitcherLabel(activeAccount)}') && !src.includes('Active account:') && src.includes('  useI18n();');
  const tokensOk = (src) => src.includes('<T>Find my tokens</T></Text>') && src.includes("title={shownDiscovery ? 'Search again' : 'Find my tokens'}");
  const tokenGasOk = (src) => { const b = fnBodyOf(src, 'settingsTokensFeeSentence'); return b.includes("t('settings.tokens.fee')") && b.includes("t('settings.tokens.feeUsdc',") && !b.includes('The network fee'); };
  const chipOk = (src) => src.includes("label: t('limits.token.native', { symbol: nativeSymbol })") && !src.includes('(network coin)`');
  check('Contacts: the saved-contact label and its spoken label come from the table', contactsOk(contactsSrc));
  check('AccountSwitcher: the spoken label comes from accountSwitcherLabel, re-rendered on a language change', switcherOk(switcherSrc));
  check('TokensScreen: the "Find my tokens" title goes through <T>; the button\'s English titles are table entries Button localizes', tokensOk(tokensSrc) &&
    I.idOfEnglish('Find my tokens') === 'tokens.find.title' && I.idOfEnglish('Search again') === 'tokens.find.again');
  check('token-gas.ts: settingsTokensFeeSentence builds through the table (no English left in its body)', tokenGasOk(tokenGasSrc));
  check('spending-policy.ts: the network coin\'s chip label goes through the table', chipOk(spendSrc7));
  // Mutants.
  const esMissing7 = { ...es };
  delete esMissing7['contacts.saved'];
  caught7('pass p28-emu2: a Spanish line missing for a migrated id', [...SEVENTH, ...P28_EMU2_NEW].some((id) => typeof esMissing7[id] !== 'string'));
  const drifted7 = GOLDEN7.cases.find((c) => c.fn === 'accountSwitcherLabel');
  caught7('pass p28-emu2: a module whose English differs from i18n-seventh-pass-golden.json (a golden case one character off)',
    (await goldenProblems([{ ...drifted7, out: `${drifted7.out}x` }], SEVENTH_MODULES)).length === 1);
  caught7('pass p28-emu2: a Spanish template that dropped its placeholder (the coin chip)',
    !SEVENTH.every(draftOkIn(en, { ...es, 'limits.token.native': es['limits.token.native'].replace('{symbol}', 'la moneda') })));
  caught7('pass p28-emu2: a Spanish draft left as the English text (the saved-contact label)',
    !SEVENTH.every(draftOkIn(en, { ...es, 'contacts.saved': en['contacts.saved'] })));
  caught7('pass p28-emu2: the saved-contact English literal restored', !contactsOk(contactsSrc.replace("{t('contacts.saved')}</Text>", 'Saved contact</Text>')));
  caught7('pass p28-emu2: the inline English switcher label restored',
    !switcherOk(switcherSrc.replace('accessibilityLabel={accountSwitcherLabel(activeAccount)}', 'accessibilityLabel={`Active account: ${activeAccount.name}. Switch account`}')));
  caught7('pass p28-emu2: the old English-only fee sentence restored',
    !tokenGasOk(tokenGasSrc.replace("? t('settings.tokens.fee')", "? 'The network fee for a token send is normally paid in ETH (test ETH on test networks), not in the token.'")));
}
check(`pass p28-emu2: at least five mutants of its own, all caught (${SEVENTH_CAUGHT} of ${SEVENTH_MUTANTS})`, SEVENTH_MUTANTS >= 5 && SEVENTH_CAUGHT === SEVENTH_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: the stored language choice (device-wide, through the storage seam)');
// ---------------------------------------------------------------------------
{
  check('the key is declared in the seam: shiba-wallet.language.v1, device scope, AsyncStorage',
    STORE_KEYS.language.name === 'shiba-wallet.language.v1' && STORE_KEYS.language.scope === 'device' && STORE_KEYS.language.backing === 'async-storage' &&
      storeKeyScope('shiba-wallet.language.v1') === 'device' && LS.LANGUAGE_STORE_KEY === 'shiba-wallet.language.v1');
  check('the stored form is {"v":1,"language":…} and reads back',
    LS.serializeLanguageChoice('es') === '{"v":1,"language":"es"}' && ['system', 'en', 'es'].every((c) => LS.parseLanguageChoice(LS.serializeLanguageChoice(c)) === c));
  check('a missing or malformed record reads as "system" (wrong version, extra key, unknown language, not JSON, an array)',
    [null, '{"v":2,"language":"es"}', '{"v":1,"language":"es","x":1}', '{"v":1,"language":"fr"}', 'es', '[]', '{"language":"es"}', '', 'null'].every((raw) => LS.parseLanguageChoice(raw) === 'system'));
  check('serializing an unknown choice throws', (() => { try { LS.serializeLanguageChoice('fr'); return false; } catch { return true; } })());
  const store = memoryStore();
  await LS.saveLanguageChoice(store, 'es');
  check('saved through the seam under exactly that key', store.map.get('shiba-wallet.language.v1') === '{"v":1,"language":"es"}' && store.map.size === 1);
  check('loaded back', (await LS.loadLanguageChoice(store)) === 'es');
  const decoy = profileBoundStore(store, { keyPrefix: 'w2' });
  check('a second wallet profile (a duress decoy) reads the SAME choice (device scope, never prefixed)', (await LS.loadLanguageChoice(decoy)) === 'es');
  await LS.saveLanguageChoice(decoy, 'en');
  check('…and its change is the phone\'s change (one record, unprefixed)', store.map.size === 1 && store.map.get('shiba-wallet.language.v1') === '{"v":1,"language":"en"}');
  const broken = { getItem: async () => { throw new Error('storage down'); }, setItem: async () => { throw new Error('storage down'); } };
  check('an unreadable store reads as "system"', (await LS.loadLanguageChoice(broken)) === 'system');
}
{
  // The controller, with the applied language recorded instead of the module state.
  const make = (store, tag = 'es_ES') => {
    const applied = [];
    const c = createLanguageController({ store, deviceTag: () => tag, apply: (l) => applied.push(l) });
    return { c, applied };
  };
  const s1 = memoryStore();
  await LS.saveLanguageChoice(s1, 'en');
  const a = make(s1);
  const started = a.c.start();
  const sync = [...a.applied];
  await started;
  check('start applies the device language at once (before the stored choice is read), then the stored choice',
    sync.join() === 'es' && a.applied.join() === 'es,en' && a.c.choice() === 'en' && a.c.language() === 'en');
  check('start runs once', (await a.c.start(), a.applied.length === 2));
  const b = make(memoryStore(), 'en_US');
  await b.c.start();
  check('with nothing stored the choice is "system" and follows the device', b.c.choice() === 'system' && b.c.language() === 'en');
  let notified = 0;
  b.c.subscribe(() => { notified += 1; });
  await b.c.choose('es');
  check('choose saves first, then applies and notifies', b.c.language() === 'es' && b.applied.at(-1) === 'es' && notified === 1);
  const failing = memoryStore();
  failing.setItem = async () => { throw new Error('disk full'); };
  const d = make(failing, 'en_US');
  await d.c.start();
  const before = d.applied.length;
  const refused = await d.c.choose('es').then(() => false, () => true);
  check('a failed save throws and changes nothing (no language applied, the choice unchanged)', refused && d.applied.length === before && d.c.choice() === 'system' && d.c.language() === 'en');
  const slow = memoryStore();
  await LS.saveLanguageChoice(slow, 'en');
  const realGet = slow.getItem;
  let release;
  slow.getItem = (k) => new Promise((resolve) => { release = () => resolve(realGet(k)); });
  const e = make(slow, 'en_US');
  const pending = e.c.start();
  await e.c.choose('es');
  release();
  await pending;
  check('a choice made while the stored one is still being read wins over the late read', e.c.choice() === 'es' && e.c.language() === 'es');
}
{
  const app = read('App.tsx');
  const settings = readScreen(appSource, 'Settings', 'ScrollView');
  check('the app starts the controller during its first render (React.useState initializer)', app.includes('React.useState(() => appLanguage().start());'));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Settings offers System / English / Español from LANGUAGE_CHOICES through the controller, and says when a save failed',
    settings.includes('<LanguageSection />') && settings.includes('LANGUAGE_CHOICES.map((c) => {') && settings.includes("controller.choose(next).catch((e: unknown) => setFailed(e instanceof Error ? e.message || e.name : String(e)));") &&
      settings.includes("t('settings.language.saveFailed')"));
  // Pass p22b: the device showed the failure sentence with no way to read its
  // cause; the store's error is now shown under it as a technical line.
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …and under the failure sentence, the store\'s own error as a technical line',
    /\{t\('settings\.language\.saveFailed'\)\}<\/Text>\s*<TechnicalDetail text=\{failed\} \/>/.test(settings) && settings.includes('const [failed, setFailed] = useState<string | null>(null);'));
  // Phase 22 polish (the guardian share-text residual): texts prepared for
  // someone else stay in English and name the English screens; the Language
  // section says so instead of translating them (the reader's language is
  // not the sender's).
  const recoverySrc = read('src/wallet/recovery.ts');
  const multisigSrc = read('src/wallet/multisig.ts');
  const sharedNoteShown = (src) =>
    /<Text style=\{\[styles\.hint, \{ color: theme\.textMuted \}\]\}>\{t\('settings\.language\.amounts'\)\}<\/Text>\s*<Text style=\{\[styles\.hint, \{ color: theme\.textMuted \}\]\}>\{t\('settings\.language\.shared'\)\}<\/Text>/.test(src);
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Settings → Language says texts for someone else stay in English and name English screens (exact), after the amounts note',
    en['settings.language.shared'] === 'Texts the wallet prepares for someone else to read, such as a recovery request for your guardians or a multisig signing request, stay in English in every language, and the screens they point to are named in English (for example Settings → Smart account → Guardians (social recovery)).' &&
      typeof es['settings.language.shared'] === 'string' && es['settings.language.shared'].includes('Settings → Smart account → Guardians (social recovery)') && sharedNoteShown(settings));
  // Phase 23 item 8 (the third pass): multisig.ts now builds the Multisig
  // screen's sentences through t(), so the import alone no longer tells; the
  // share texts and what they carry (the export record's text, the request's
  // share text, the shape label and display name, the call descriptions
  // stored in each operation's summary) are checked to build no text through
  // the accessor, and to come out in English with Spanish active (below).
  check('…and that is true: the guardian and multisig share texts are built without the accessor, and the guardian one names the English path',
    !/from '\.\.\/i18n|from '\.\.\/i18n\/index/.test(recoverySrc) && sharedTextsPlainFor(multisigSrc) &&
      recoverySrc.includes("'Shiba Wallet: Settings → Guardians (social recovery) → Approve a recovery (as a guardian), then paste '"));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught (polish): the shared-texts sentence dropped from the Language section',
    !sharedNoteShown(settings.replace("{t('settings.language.shared')}", '')));
}

// ---------------------------------------------------------------------------
console.log('check-i18n: mutants (each must be caught)');
// ---------------------------------------------------------------------------
const MUTANT_DIR = join(HERE, `.mutants-i18n-${process.pid}`);
mkdirSync(MUTANT_DIR, { recursive: true });
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
let mutants = 0;
let mutantsCaught = 0;
/** Imports a copy of src/i18n/<file> with one replacement; its relative imports point at the real modules. */
async function mutant(file, from, to) {
  const src = read(`src/i18n/${file}`);
  if (!src.includes(from)) throw new Error(`mutant anchor missing in ${file}: ${from}`);
  let text = src.replace(from, to);
  const i18nDir = pathToFileURL(join(SRC, 'i18n')).href;
  const srcDir = pathToFileURL(SRC).href;
  text = text.replace(/from '\.\/([^']+)'/g, (_, p) => `from '${i18nDir}/${p}'`).replace(/from '\.\.\/([^']+)'/g, (_, p) => `from '${srcDir}/${p}'`);
  mutants += 1;
  const out = join(MUTANT_DIR, `m${mutants}-${file}`);
  writeFileSync(out, text);
  return import(pathToFileURL(out).href);
}
function caught(name, wasCaught) {
  if (wasCaught) mutantsCaught += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
{
  const m = await mutant('index.ts', "return fill(typeof own === 'string' ? own : (tables.en[id] ?? en[id]), params);", 'return fill(typeof own === \'string\' ? own : id, params);');
  caught('no English fallback (a missing Spanish entry shows its id)', m.translateFrom({ en, es: {} }, 'es', 'inbox.empty') !== en['inbox.empty']);
}
{
  const m = await mutant('index.ts', '  if (!m || (!m[1] && !m[3])) return text;', '  if (!m || true) return text;');
  caught('decorated labels no longer translated ("Send ↗" stays English)', m.localizeIn('es', 'Send ↗') !== 'Enviar ↗');
}
{
  const m = await mutant('index.ts', "  const own = tables[language][id];", "  const own = tables.es[id];");
  caught('the language ignored (Spanish shown whatever the language)', m.translateFrom({ en, es }, 'en', 'inbox.empty') !== en['inbox.empty']);
}
{
  const m = await mutant('language-store.ts', '    return LANGUAGE_CHOICES.includes(record.language as LanguageChoice) ? (record.language as LanguageChoice) : \'system\';', "    return record.language as LanguageChoice;");
  caught('the stored choice accepted whatever language it names', m.parseLanguageChoice('{"v":1,"language":"fr"}') !== 'system');
}
{
  const m = await mutant('app-language.ts', '      await saveLanguageChoice(deps.store, choice);\n      chosenThisLaunch = true;\n      set(choice);', '      chosenThisLaunch = true;\n      set(choice);\n      await saveLanguageChoice(deps.store, choice);');
  const failing = memoryStore();
  failing.setItem = async () => { throw new Error('disk full'); };
  const applied = [];
  const c = m.createLanguageController({ store: failing, deviceTag: () => 'en', apply: (l) => applied.push(l) });
  await c.start();
  await c.choose('es').catch(() => {});
  caught('applied before the save (a failed save would still switch the language)', c.language() === 'es');
}
{
  const m = await mutant('format.ts', "  if (language === 'en') return timestampLabel(entry, nowMs);", "  if (language === 'xx') return timestampLabel(entry, nowMs);");
  const now = Date.UTC(2026, 9, 19, 12);
  const old = { timestamp: Math.floor(now / 1000) - 86_400 * 3, confirmed: true };
  caught('English Activity times no longer history.ts timestampLabel (a date three days back)', m.localTimestampLabel(old, now, 'en', false) !== timestampLabel(old, now));
}
{
  const m = await mutant('readiness-text.ts', "  protected: 'readiness.blockers.protected',\n  unprotected: 'readiness.blockers.unprotected',", "  protected: 'readiness.blockers.unprotected',\n  unprotected: 'readiness.blockers.protected',");
  const f = R.featureReadiness('eoa-send');
  caught('the phrase-protection clauses swapped in the readiness reasons', m.readinessReasonText(f, 'protected') !== R.readinessDisplayReason(f, 'protected'));
}
{
  const m = await mutant('banner.ts', "  if (custom) return t('banner.testnet.custom', { network: custom[1], symbol: custom[2] });", "  if (custom) return t('banner.testnet', { network: custom[1] });");
  const custom = 'TESTNET — Linea Sepolia test mode is on (a network you added). Amounts are test ETH, not real funds.';
  caught('a network the user added banner-ed like a built-in one (its words lost)', m.testnetBannerText(custom) !== custom);
}
// Phase 24 item 4 (the iOS second pass): "System" on iOS (finding 1), the
// article before a network name (finding 5), the iOS forms of the reminder
// notes (finding 4).
{
  const DL = await import('../src/i18n/device-locale.ts');
  const AR = await import('../src/i18n/article.ts');
  const pick = (o) => DL.pickDeviceLocaleTag({ platform: 'ios', nativeLocaleIdentifier: undefined, appleLanguages: undefined, intlLocale: undefined, ...o });
  check('iOS: the first AppleLanguages entry decides, ahead of Intl (which follows the app bundle\'s own languages: English only)',
    pick({ appleLanguages: ['es-ES', 'en-US'], intlLocale: 'en_US' }) === 'es-ES' &&
      I.resolveLanguage('system', pick({ appleLanguages: ['es-ES', 'en-US'], intlLocale: 'en_US' })) === 'es' &&
      I.resolveLanguage('system', pick({ appleLanguages: ['en-GB', 'es-ES'], intlLocale: 'en_US' })) === 'en');
  check('iOS: a missing, empty or malformed AppleLanguages falls back to Intl, then to null',
    pick({ appleLanguages: undefined, intlLocale: 'es_MX' }) === 'es_MX' && pick({ appleLanguages: [], intlLocale: 'en' }) === 'en' &&
      pick({ appleLanguages: 'es', intlLocale: 'en' }) === 'en' && pick({ appleLanguages: [42, 'es'], intlLocale: 'en' }) === 'en' &&
      pick({ appleLanguages: [''], intlLocale: '' }) === null);
  check('Android: I18nManager\'s localeIdentifier first; AppleLanguages never used off iOS',
    DL.pickDeviceLocaleTag({ platform: 'android', nativeLocaleIdentifier: 'es_ES', appleLanguages: ['en'], intlLocale: 'en' }) === 'es_ES' &&
      DL.pickDeviceLocaleTag({ platform: 'android', nativeLocaleIdentifier: undefined, appleLanguages: ['es'], intlLocale: 'en-US' }) === 'en-US');
  const dl = read('src/i18n/device-locale.ts');
  check('deviceLocaleTag reads Settings.get(\'AppleLanguages\') only on iOS (on Android Settings is the warning fallback) and requires react-native lazily',
    /if \(rn && sources\.platform === 'ios'\) sources\.appleLanguages = rn\.Settings\.get\('AppleLanguages'\);/.test(dl) &&
      dl.includes("rn = require('react-native') as typeof import('react-native');") && !/^import .*from 'react-native'/m.test(dl) &&
      dl.includes('return pickDeviceLocaleTag(sources);'));
  check('the article: "an" before a, e, i, o (Ethereum, Arbitrum Sepolia, OP Sepolia), "a" otherwise (Bitcoin, Dogecoin, Solana, Base Sepolia, Hoodi, Uniswap)',
    ['Ethereum', 'Ethereum Sepolia', 'Arbitrum Sepolia', 'OP Sepolia', ' ethereum', 'Imaginary'].every((w) => AR.englishIndefiniteArticle(w) === 'an') &&
      ['Bitcoin', 'Dogecoin', 'Solana', 'Base Sepolia', 'Hoodi', 'Uniswap', ''].every((w) => AR.englishIndefiniteArticle(w) === 'a'));
  const sendSrc = partsText(appSource, screenParts(appSource, 'Send'));
  const contactsSrc = read('src/screens/ContactsScreen.tsx');
  check('the Send scanner sentence: "an Ethereum address", "a Bitcoin address"; in Spanish one sentence for both; the Send and Contacts screens use the helper and no "camera at a ${" literal is left',
    AR.sendScanRationale('Ethereum') === 'Point the camera at an Ethereum address or payment-request QR code. The camera is only used to read the code.' &&
      AR.sendScanRationale('Bitcoin') === 'Point the camera at a Bitcoin address or payment-request QR code. The camera is only used to read the code.' &&
      I.translateFrom({ en, es }, 'es', 'send.scan.rationaleAn', { network: 'Ethereum' }) === I.translateFrom({ en, es }, 'es', 'send.scan.rationale', { network: 'Ethereum' }) &&
      sendSrc.includes("rationale={sendScanRationale(token || nftMode ? 'Ethereum' : account.name)}") && !sendSrc.includes("t('send.scan.rationale'") &&
      // Slice p29-Q: the Contacts sentence moved from the screen's template into article.ts contactScanRationale (through
      // the table); the anchor is the call, and its English is the sentence the template built, with the same article.
      contactsSrc.includes("rationale={contactScanRationale(addNetwork?.network.label ?? '')}") &&
      AR.contactScanRationale('Ethereum Sepolia') === 'Point the camera at an Ethereum Sepolia address QR code. The camera is only used to read the code.' &&
      AR.contactScanRationale('Base Sepolia') === 'Point the camera at a Base Sepolia address QR code. The camera is only used to read the code.' &&
      !/camera at a \$\{/.test(sendSrc + contactsSrc));
  check('the reminder notes per platform: iOS gets the iOS forms (no "Android", no "force stop"), every other platform the Android ones unchanged; both screens pick by Platform.OS',
    inbox.inboxScheduledNote('ios') === en['inbox.scheduledNoteIos'] && inbox.inboxScheduledNote('android') === en['inbox.scheduledNote'] &&
      notif.notificationsLimitsNote('ios') === en['settings.notifications.limitsIos'] && notif.notificationsLimitsNote('android') === en['settings.notifications.limits'] &&
      !/Android|force stop/.test(en['inbox.scheduledNoteIos'] + en['settings.notifications.limitsIos']) &&
      read('src/screens/InboxScreen.tsx').includes('{localize(inboxScheduledNote(Platform.OS))}') &&
      read('src/components/NotificationScheduler.tsx').includes('{localize(notificationsLimitsNote(Platform.OS))}') &&
      I.localizeIn('es', inbox.inboxScheduledNote('ios')) === es['inbox.scheduledNoteIos'] && I.localizeIn('es', notif.notificationsLimitsNote('ios')) === es['settings.notifications.limitsIos']);
  check('the inbox intro and empty line name what is listed and send the rest to Activity (exact)',
    en['inbox.intro'].includes("A transaction sent from the wallet's own screens, such as Send, is not listed here; Activity lists it.") &&
      !/reminders, alerts and sent transactions/.test(en['inbox.intro'] + en['inbox.empty']));
  const m1 = await mutant('device-locale.ts', "  if (sources.platform === 'ios' && Array.isArray(sources.appleLanguages) && nonEmpty(sources.appleLanguages[0])) {", "  if (false && Array.isArray(sources.appleLanguages)) {");
  caught('iOS "System" back on Intl alone (the Simulator in Spanish reads English)', m1.pickDeviceLocaleTag({ platform: 'ios', appleLanguages: ['es-ES'], intlLocale: 'en_US' }) !== 'es-ES');
  const m2 = await mutant('article.ts', "  return /^[aeio]/i.test(word.trim()) ? 'an' : 'a';", "  return 'a';");
  caught('the article always "a" ("a Ethereum address")', !m2.sendScanRationale('Ethereum').startsWith('Point the camera at an Ethereum'));
}
// Phase 24, the Solana-pass fix slice: the Solana devnet banner (finding 2), the Solana token-fee line (finding 3),
// the Solana devnet readiness line (finding 4), the inbox notes and hints (the dfb5eba leftover) and the two Max
// sentences for a lowering the fee did not cause (the iOS pass, finding 11).
{
  const SEND = await import('../src/wallet/send.ts');
  const BANNER = await import('../src/i18n/banner.ts');
  check('the Solana devnet banner (exact, both languages): its own sentence, test SOL and devnet tokens, not the Ethereum one',
    en['banner.solanaDevnet'] === 'TESTNET — Solana devnet is on. Amounts are test SOL and devnet tokens, not real funds.' &&
      BANNER.solanaDevnetBannerText() === en['banner.solanaDevnet'] &&
      I.translateFrom({ en, es }, 'es', 'banner.solanaDevnet') === es['banner.solanaDevnet'] && /devnet de Solana/.test(es['banner.solanaDevnet']));
  // Pass p24-recheck finding 6: the line said "(test SOL on devnet)" under mainnet rows too. Two forms now, chosen by
  // the network the listed tokens belong to. Its rewording is checked here by the exact texts.
  const homeFeeLine = "{tokensHere.length > 0 ? (\n              <Text style={[styles.manageTokens, { color: theme.textMuted }]}>\n                {t(network === SOLANA_DEVNET_ROW_CAIP2 ? 'home.solanaTokens.feeDevnet' : 'home.solanaTokens.fee')}\n              </Text>";
  const feeTextsOk = (e, s) =>
    e['home.solanaTokens.fee'] === 'The network fee for a Solana token send is paid in SOL, not in the token.' &&
    e['home.solanaTokens.feeDevnet'] === 'The network fee for a Solana token send is paid in test SOL, not in the token.' &&
    s['home.solanaTokens.fee'] === 'La comisión de red de un envío de tokens de Solana se paga en SOL, no en el token.' &&
    s['home.solanaTokens.feeDevnet'] === 'La comisión de red de un envío de tokens de Solana se paga en SOL de prueba, no en el token.' &&
    !/devnet/.test(e['home.solanaTokens.fee'] + s['home.solanaTokens.fee']);
  check('Home: the Solana token-fee line (exact, two forms) is drawn under the Solana tokens, only when some are listed, through the table: test SOL on devnet, SOL otherwise, never "(test SOL on devnet)"',
    feeTextsOk(en, es) && read('src/screens/HomeScreen.tsx').includes(homeFeeLine));
  check('…mutant caught: the screen choosing the devnet form unconditionally',
    !read('src/screens/HomeScreen.tsx').replace("network === SOLANA_DEVNET_ROW_CAIP2 ? 'home.solanaTokens.feeDevnet' : 'home.solanaTokens.fee'", "'home.solanaTokens.feeDevnet'").includes(homeFeeLine));
  check('…mutant caught: the old one-sentence form restored for both languages (it named devnet under mainnet rows)',
    !feeTextsOk({ ...en, 'home.solanaTokens.fee': 'The network fee for a Solana token send is paid in SOL (test SOL on devnet), not in the token.' }, es) &&
      !feeTextsOk(en, { ...es, 'home.solanaTokens.fee': 'La comisión de red de un envío de tokens de Solana se paga en SOL (SOL de prueba en devnet), no en el token.' }));
  const spl = R.FEATURE_READINESS.find((f) => f.id === 'spl-tokens');
  check('readiness: the spl-tokens row gets the Solana devnet line (exact; it names the “Use Solana devnet” switch), no other row does, and the Settings hint below the list adds it after the shared hint',
    en['readiness.solanaDevnet'] === 'Solana token sends work on Solana devnet, which the “Use Solana devnet” switch under Settings → Networks turns on, separately from the Ethereum test network.' &&
      RT.readinessRowNoteText(spl) === en['readiness.solanaDevnet'] && R.FEATURE_READINESS.filter((f) => RT.readinessRowNoteText(f) !== null).length === 1 &&
      // Phase 28 item 5: the switch's label is in the table now, so the Spanish line quotes its Spanish label.
      es['readiness.solanaDevnet'].includes(`“${es['settings.solanaDevnet.label']}”`) && es['settings.solanaDevnet.label'] === 'Usar Solana devnet' &&
      readScreen(appSource, 'Settings', 'ScrollView').includes('{readinessHintText()} {readinessSolanaDevnetText()}') &&
      readScreen(appSource, 'Settings', 'ScrollView').includes('{readinessRowNoteText(feature) !== null ? ('));
  const homeSrc = read('src/screens/HomeScreen.tsx');
  const settingsSrc = readScreen(appSource, 'Settings', 'ScrollView');
  const inboxNotesOk = (e) =>
    e['inbox.pinNote'].endsWith('such as the recurring-payment banner, price alerts, requests from connected apps that the wallet sent, and speed-ups and cancellations.') &&
      e['inbox.passphraseNote'] === e['inbox.pinNote'].replace('The app PIN is on', 'The app passphrase is on') &&
      e['settings.openInbox.hint'] === 'Lists what the wallet has told you: reminders, alerts, requests from connected apps that it sent, and speed-ups and cancellations' &&
      e['home.link.inbox.hint'] === 'Reminders, alerts, requests from connected apps that the wallet sent, speed-ups and cancellations' &&
      settingsSrc.includes(`accessibilityHint="${e['settings.openInbox.hint']}"`) && homeSrc.includes(`'${e['home.link.inbox.hint']}')`) &&
      !['inbox.pinNote', 'inbox.passphraseNote', 'settings.openInbox.hint', 'home.link.inbox.hint'].some((id) => /sent transactions|transacciones enviadas/.test(e[id] + es[id]));
  check('the inbox notes and both inbox link hints name what the inbox lists and never "sent transactions" (exact; the screens pass the new English)',
    inboxNotesOk(en));
  // The old wording a mutant puts back is the fixture's record of it (used as text only).
  check('…mutant caught: the old inbox PIN note restored',
    !inboxNotesOk({ ...en, 'inbox.pinNote': FIXTURE.changed['inbox.pinNote'].before }));
  // Phase 29 item 1 (a): the worst-case sentence states the estimate, the margin
  // (its percentage a placeholder filled from aa.ts AA_GAS_ESTIMATE_MARGIN_PERCENT,
  // never a literal) and the product; the Spanish draft has the same placeholders.
  {
    const id = 'send.aa.worstCase';
    const ph = (x) => (x.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join();
    const worstCaseOk = (e, sp) =>
      e[id] === 'Worst case at {gwei} gwei max fee × {gas} gas: the gas limits from the bundler’s estimate ({estimate} gas) plus a {percent}% margin ({margin} gas) in case the estimate moves slightly before signing. Nothing above this amount is ever signed. The margin is not part of the signed operation, so it is never charged.' &&
        ph(sp[id]) === ph(e[id]) && ph(e[id]) === '{estimate},{gas},{gwei},{margin},{percent}' && !/\d\s?%/.test(e[id] + sp[id]);
    check('phase 29 item 1 (a): the worst-case sentence (exact English) states the estimate, the margin from a placeholder and the product; the Spanish draft has the same placeholders and no literal percentage',
      worstCaseOk(en, es));
    // The old wording a mutant puts back is the fixture's record of it (used as text only).
    check('…mutant caught: the old worst-case sentence restored', !worstCaseOk({ ...en, [id]: FIXTURE.changed[id].before }, es));
  }
  const q = (reason) => ({ amount: 5n, maxAdjustment: { requested: 9n, ...(reason ? { reason } : {}) } });
  const wei = (v) => `${v} wei`;
  check('the Max sentences: "fee" and no reason keep the old sentence; "gas" and "balance" have their own, and neither says the network fee rose',
    SEND.maxAdjustmentSentence(q(null), wei) === 'The amount was lowered from 9 wei to 5 wei because the network fee rose after you tapped Max. The amount plus the worst-case fee now equals your balance.' &&
      SEND.maxAdjustmentSentence(q('fee'), wei) === SEND.maxAdjustmentSentence(q(null), wei) &&
      SEND.maxAdjustmentSentence(q('gas'), wei) === 'The amount was lowered from 9 wei to 5 wei because the gas needed for this transfer is more than was reserved when you tapped Max; the fee per unit of gas did not rise. The amount plus the worst-case fee now equals your balance.' &&
      SEND.maxAdjustmentSentence(q('balance'), wei) === 'The amount was lowered from 9 wei to 5 wei because the balance is lower than when you tapped Max; the network fee did not rise. The amount plus the worst-case fee now equals your balance.' &&
      !/network fee rose/.test(SEND.maxAdjustmentSentence(q('gas'), wei) + SEND.maxAdjustmentSentence(q('balance'), wei)) &&
      I.translateFrom({ en, es }, 'es', 'send.maxAdjustmentGas', { requested: '9', amount: '5' }).startsWith('El importe se redujo de 9 a 5 porque el gas'));
  // The smart-account trim slice: the same three reasons for the smart account (aa.ts aaMaxAdjustmentSentence).
  const AA = await import('../src/wallet/aa.ts');
  check('the smart-account Max sentences: "fee" and no reason keep the old sentence; "gas" and "balance" have their own, about "your smart account", and neither says the network fee rose',
    AA.aaMaxAdjustmentSentence(q(null), wei) === "The amount was lowered from 9 wei to 5 wei because the network fee rose after you tapped Max. The amount plus the worst-case fee now fits the smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee." &&
      AA.aaMaxAdjustmentSentence(q('fee'), wei) === AA.aaMaxAdjustmentSentence(q(null), wei) &&
      AA.aaMaxAdjustmentSentence(q('gas'), wei) === "The amount was lowered from 9 wei to 5 wei because the gas needed for this transfer from your smart account is more than was reserved when you tapped Max; the fee per unit of gas did not rise. The amount plus the worst-case fee now fits your smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee." &&
      AA.aaMaxAdjustmentSentence(q('balance'), wei) === "The amount was lowered from 9 wei to 5 wei because your smart account's balance is lower than when you tapped Max; the network fee did not rise. The amount plus the worst-case fee now fits your smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee." &&
      !/network fee rose/.test(AA.aaMaxAdjustmentSentence(q('gas'), wei) + AA.aaMaxAdjustmentSentence(q('balance'), wei)) &&
      I.translateFrom({ en, es }, 'es', 'aa.maxAdjustmentGas', { requested: '9', amount: '5' }).startsWith('El importe se redujo de 9 a 5 porque el gas que necesita esta transferencia desde tu cuenta inteligente') &&
      I.translateFrom({ en, es }, 'es', 'aa.maxAdjustmentBalance', { requested: '9', amount: '5' }).startsWith('El importe se redujo de 9 a 5 porque el saldo de tu cuenta inteligente'));
  check('…the "gas" and "balance" forms differ from the old sentence (a sentence that ignored the reason would give the old one for both)',
    AA.aaMaxAdjustmentSentence(q('gas'), wei) !== AA.aaMaxAdjustmentSentence(q(null), wei) && AA.aaMaxAdjustmentSentence(q('balance'), wei) !== AA.aaMaxAdjustmentSentence(q(null), wei));
}
// Pass p24-unblock fixes: the Solana token Send link names its network (finding 5) and the Solana Activity rows say
// what a token transfer moved, and to or from whom (finding 2). Exact English and Spanish; same placeholders.
{
  const A11Y = await import('../src/a11y.ts');
  const WANT_EN = {
    'home.solanaToken.send': 'Send {symbol} on {network}',
    'home.solanaToken.send.hint': 'Sends {symbol} on {network}',
    'activity.solana.sent': 'Sent {amount} {asset} to {to}',
    'activity.solana.sentUnnamed': 'Sent {amount} {asset}; the transaction does not name one recipient',
    'activity.solana.received': 'Received {amount} {asset} from {from}',
    'activity.solana.receivedUnnamed': 'Received {amount} {asset}; the transaction does not name one sender',
    'activity.solana.unknownToken': 'of the token with mint {mint}',
    'activity.solana.nativeOut': 'In the same transaction, {amount} {symbol} also left this account besides the network fee (a token transfer can pay rent for the recipient’s new token account)',
    'activity.solana.nativeIn': 'In the same transaction, {amount} {symbol} also arrived in this account',
  };
  const WANT_ES = {
    'home.solanaToken.send': 'Enviar {symbol} en {network}',
    'home.solanaToken.send.hint': 'Envía {symbol} en {network}',
    'activity.solana.sent': 'Enviaste {amount} {asset} a {to}',
    'activity.solana.sentUnnamed': 'Enviaste {amount} {asset}; la transacción no indica un único destinatario',
    'activity.solana.received': 'Recibiste {amount} {asset} de {from}',
    'activity.solana.receivedUnnamed': 'Recibiste {amount} {asset}; la transacción no indica un único remitente',
    'activity.solana.unknownToken': 'del token con mint {mint}',
    'activity.solana.nativeOut': 'En la misma transacción también salieron {amount} {symbol} de esta cuenta, además de la comisión de red (una transferencia de tokens puede pagar el alquiler de la nueva cuenta de token del destinatario)',
    'activity.solana.nativeIn': 'En la misma transacción también llegaron {amount} {symbol} a esta cuenta',
  };
  const tablesOk = (e, sp) => UNBLOCK_FIX_NEW.every((id) => e[id] === WANT_EN[id] && sp[id] === WANT_ES[id] && placeholders(e[id]).join() === placeholders(sp[id]).join());
  check('p24-unblock: the nine new lines, English and Spanish (exact), each with the same placeholders in both', tablesOk(en, es));
  check('p24-unblock: the Solana token Send link and its hint name the network (exact, both languages)',
    A11Y.solanaTokenSendLinkText('USDC', 'Solana devnet') === 'Send USDC on Solana devnet' &&
      A11Y.solanaTokenSendLinkHint('EURC', 'Solana devnet') === 'Sends EURC on Solana devnet' &&
      I.translateFrom({ en, es }, 'es', 'home.solanaToken.send', { symbol: 'USDC', network: 'Solana devnet' }) === 'Enviar USDC en Solana devnet');
  caughtP('p24-unblock: an Activity sentence changed by one character', !tablesOk({ ...en, 'activity.solana.sent': 'Sent {amount} {asset} to {to}.' }, es));
  caughtP('p24-unblock: a Spanish Activity sentence that dropped its placeholder', !tablesOk(en, { ...es, 'activity.solana.received': 'Recibiste {amount} {asset}' }));
}
{
  // Pass p24-solfix2 finding A: the row's spoken fee, and the native Solana
  // rows' sentences (finding E), which reuse activity.solana.sent / received
  // with the network's coin as the asset.
  const A11Y = await import('../src/a11y.ts');
  const feeOk = (e, sp) => e['activity.row.feeHidden'] === 'fee hidden' && sp['activity.row.feeHidden'] === 'comisión oculta';
  check('p24-solfix2: the new "fee hidden" line, English and Spanish (exact); the spoken fee in Spanish uses the existing "comisión"', feeOk(en, es) &&
    (() => {
      I.setActiveLanguage('es');
      try {
        return A11Y.activityRowSpokenFee({ fee: '0.000005', symbol: 'SOL de prueba', hidden: false }) === 'comisión 0.000005 SOL de prueba' &&
          A11Y.activityRowSpokenFee({ fee: '0.000005', symbol: 'x', hidden: true }) === 'comisión oculta';
      } finally {
        I.setActiveLanguage('en');
      }
    })());
  caughtP('p24-solfix2: the "fee hidden" line changed by one character', !feeOk({ ...en, 'activity.row.feeHidden': 'fee hidden.' }, es));
  check('p24-solfix2 finding E: a native row\'s sentence is the token sentence with the network\'s coin (exact)',
    I.t('activity.solana.received', { amount: '0.05', asset: 'test SOL', from: '6TgS…455t' }) === 'Received 0.05 test SOL from 6TgS…455t');
}
// ---------------------------------------------------------------------------
console.log('check-i18n: phase 29 item 5, slice p29-K — the Spanish sweep');
// ---------------------------------------------------------------------------
// The user-facing texts of screens and components that did not go through the accessor before this slice, the
// entries the fixture records with "base": "c6e0446": each has a Spanish draft keeping the placeholders, all of them
// sit in one delimited block at the end of each table, and none of the new wording names a nonce or a lane. The
// entries whose English a screen shows from an exported constant of a wallet module (P29K_CONSTANT_SOURCES) must
// still equal that constant, so a later change to the constant cannot leave a stale entry behind.
let P29K_MUTANTS = 0;
let P29K_CAUGHT = 0;
function caughtK(name, wasCaught) {
  P29K_MUTANTS += 1;
  if (wasCaught) P29K_CAUGHT += 1;
  check(`mutant caught (slice p29-K): ${name}`, wasCaught);
}
{
  const P29K = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === 'c6e0446').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => P29K.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (String(x).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id].trim() !== '' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  check(`slice p29-K: ${P29K.length} ids recorded from c6e0446 (${kinds[0]} literals, ${kinds[1]} templates, no composites), each with a Spanish draft that differs from the English and keeps its placeholders`,
    P29K.length === P29K_COUNT && kinds.join() === P29K_KINDS && P29K.every((id) => draftOk(en, es, id)), P29K.filter((id) => !draftOk(en, es, id)).join(', '));
  // Six entries carry "nonce" in English because the app said so before the slice (the regular transactions'
  // speed-up and cancel texts and Solana's no-replacement sentence), and the Spanish keeps the same technical word.
  // Every other p29-K entry names neither a nonce nor a lane.
  const NONCE_BEFORE = ['pending.cancel.hint', 'pending.solana.cannotReplace', 'pending.replace.cancelExplainer', 'pending.replace.speedUpExplainer', 'pending.nonceUsed', 'pending.replace.replaces'];
  const laneIds = (e, sp) => P29K.filter((id) => /\bnonce|\blane|\bcarril/i.test(`${e[id]} ${sp[id]}`));
  const laneOk = (e, sp) => laneIds(e, sp).sort().join() === [...NONCE_BEFORE].sort().join();
  check('slice p29-K: no entry names a nonce or a lane, except the six whose English said "nonce" before the slice',
    laneOk(en, es), laneIds(en, es).join(', '));
  const constantsOk = (table) => P29K_CONSTANT_SOURCES.every(([id]) => P29K.includes(id) && typeof P29K_CONSTANTS[id] === 'string' && P29K_CONSTANTS[id] === table[id]);
  check(`slice p29-K: the ${P29K_CONSTANT_SOURCES.length} entries shown from an exported wallet constant equal that constant`, constantsOk(en));
  const enSrcK = read('src/i18n/en.ts');
  const esSrcK = read('src/i18n/es.ts');
  const blockK = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN slice p29-K');
    const e = src.lastIndexOf('// ---- END slice p29-K ----');
    return b > 0 && e > b && P29K.every((id) => { const at = src.indexOf(`  '${id}':`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('slice p29-K: all of them in one delimited block at the end of each table', blockK(enSrcK) && blockK(esSrcK));
  // In Spanish, a sample of the migrated lines reads in Spanish through the accessor (t, tx and localize).
  const spanishK = (() => {
    I.setActiveLanguage('es');
    try {
      return I.tx('Manage accounts') === 'Gestionar cuentas' && I.t('splTokens.title', { network: 'Solana devnet' }) === 'Tokens de Solana · Solana devnet' &&
        I.localize('Reload') === 'Recargar' && I.t('connections.session.account', { account: 'Account 1' }) === 'Cuenta: Account 1';
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-K: in Spanish the accessor gives the drafts (a literal by its English, a template by its id, a Button-style localize)', spanishK);
  // Mutants.
  const someLiteral = P29K.find((id) => FIXTURE.literal[id]);
  const someTemplate = P29K.find((id) => FIXTURE.template[id]);
  const esMissingK = { ...es };
  delete esMissingK[someLiteral];
  caughtK('a p29-K Spanish draft missing', !P29K.every((id) => draftOk(en, esMissingK, id)));
  caughtK('a p29-K Spanish draft left as the English text', !P29K.every((id) => draftOk(en, { ...es, [someLiteral]: en[someLiteral] }, id)));
  caughtK('a p29-K Spanish template that dropped its placeholder', !P29K.every((id) => draftOk(en, { ...es, [someTemplate]: es[someTemplate].replace(/\{[A-Za-z][A-Za-z0-9]*\}/, '') }, id)));
  caughtK('a loose entry after the p29-K block', !blockK(enSrcK.replace('  // ---- END slice p29-K ----\n', "  // ---- END slice p29-K ----\n  'x.loose': 'Loose',\n")));
  caughtK('a p29-K id taken out of the block', !blockK(esSrcK.replace(`  '${someLiteral}':`, `  '${someLiteral}X':`)));
  caughtK('an exported wallet constant changed while its entry stayed', !constantsOk({ ...en, [P29K_CONSTANT_SOURCES[0][0]]: `${en[P29K_CONSTANT_SOURCES[0][0]]} ` }));
  caughtK('a p29-K Spanish line that names a lane', !laneOk(en, { ...es, [someLiteral]: `${es[someLiteral]} (carril 2)` }));
}
check(`slice p29-K: at least five mutants of its own, all caught (${P29K_CAUGHT} of ${P29K_MUTANTS})`, P29K_MUTANTS >= 5 && P29K_CAUGHT === P29K_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: phase 29 item 5, slice p29-L — the Spanish sweep, second part');
// ---------------------------------------------------------------------------
// The user-facing texts of the screens and components that slice p29-K left (the WalletConnect approval sheet, the
// approvals, swap, session, multisig, staking and payment-request views, the smart-account upgrade, passkey, off-line
// signing and proof screens, and the recovery family), the entries the fixture records with "base": "44c7e43". The
// same guarantees as for p29-K: each has a Spanish draft keeping the placeholders, all of them sit in one delimited
// block at the end of each table (after p29-K's),
// and the entries whose English a screen shows from an exported constant of a wallet module (P29L_CONSTANT_SOURCES)
// still equal that constant.
let P29L_MUTANTS = 0;
let P29L_CAUGHT = 0;
function caughtL(name, wasCaught) {
  P29L_MUTANTS += 1;
  if (wasCaught) P29L_CAUGHT += 1;
  check(`mutant caught (slice p29-L): ${name}`, wasCaught);
}
{
  const P29L = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '44c7e43').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => P29L.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (String(x).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id].trim() !== '' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  check(`slice p29-L: ${P29L.length} ids recorded from 44c7e43 (${kinds[0]} literals, ${kinds[1]} templates, no composites), each with a Spanish draft that differs from the English and keeps its placeholders`,
    P29L.length === P29L_COUNT && kinds.join() === P29L_KINDS && P29L.every((id) => draftOk(en, es, id)), P29L.filter((id) => !draftOk(en, es, id)).join(', '));
  const constantsOk = (table) => P29L_CONSTANT_SOURCES.every(([id]) => P29L.includes(id) && typeof P29L_CONSTANTS[id] === 'string' && P29L_CONSTANTS[id] === table[id]);
  check(`slice p29-L: the ${P29L_CONSTANT_SOURCES.length} entries shown from an exported wallet constant equal that constant`, constantsOk(en));
  const enSrcL = read('src/i18n/en.ts');
  const esSrcL = read('src/i18n/es.ts');
  const blockL = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN slice p29-L');
    const e = src.lastIndexOf('// ---- END slice p29-L ----');
    return b > 0 && e > b && b > src.lastIndexOf('// ---- END slice p29-K ----') &&
      P29L.every((id) => { const at = src.indexOf(`  '${id}':`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('slice p29-L: all of them in one delimited block at the end of each table, after the p29-K block', blockL(enSrcL) && blockL(esSrcL));
  // In Spanish, a sample of the migrated lines reads in Spanish through the accessor (t, tx and localize).
  const spanishL = (() => {
    I.setActiveLanguage('es');
    try {
      return I.tx('Approve connection') === 'Aprobar la conexión' && I.t('wc.perm.asks', { dapp: 'D', key: '0x1' }).startsWith('D pide que una clave de sesión') &&
        I.localize('Reject') === 'Rechazar';
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-L: in Spanish the accessor gives the drafts (a literal by its English, a template by its id, a Button-style localize)', spanishL);
  // Mutants.
  const someLiteral = P29L.find((id) => FIXTURE.literal[id]);
  const someTemplate = P29L.find((id) => FIXTURE.template[id]);
  const esMissingL = { ...es };
  delete esMissingL[someLiteral];
  caughtL('a p29-L Spanish draft missing', !P29L.every((id) => draftOk(en, esMissingL, id)));
  caughtL('a p29-L Spanish draft left as the English text', !P29L.every((id) => draftOk(en, { ...es, [someLiteral]: en[someLiteral] }, id)));
  caughtL('a p29-L Spanish template that dropped its placeholder', !P29L.every((id) => draftOk(en, { ...es, [someTemplate]: es[someTemplate].replace(/\{[A-Za-z][A-Za-z0-9]*\}/, '') }, id)));
  caughtL('a loose entry after the p29-L block', !blockL(enSrcL.replace('  // ---- END slice p29-L ----\n', "  // ---- END slice p29-L ----\n  'x.loose': 'Loose',\n")));
  caughtL('a p29-L id taken out of the block', !blockL(esSrcL.replace(`  '${someLiteral}':`, `  '${someLiteral}X':`)));
  caughtL('a p29-K block that ends after the p29-L block begins', !blockL(enSrcL.replace('  // ---- END slice p29-L ----\n', '  // ---- END slice p29-K ----\n  // ---- END slice p29-L ----\n')));
  caughtL('an exported wallet constant changed while its entry stayed', !constantsOk({ ...en, [P29L_CONSTANT_SOURCES[0][0]]: `${en[P29L_CONSTANT_SOURCES[0][0]]} ` }));
}
check(`slice p29-L: at least five mutants of its own, all caught (${P29L_CAUGHT} of ${P29L_MUTANTS})`, P29L_MUTANTS >= 5 && P29L_CAUGHT === P29L_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: phase 29 item 5, slice p29-M — the Spanish sweep, third part (the sentences built inside the wallet modules)');
// ---------------------------------------------------------------------------
// The sentences that wallet modules build and return, and that a screen only shows (the guardian and heir exposure
// warnings, the proposal and takeover status lines, the takeover check's coverage sentence and notes, the Approvals
// screen's notes, the passkey status, the subscription's permission-id line, the cold-signing part captions, the
// ownership-proof refusals, the price-alert rule and status lines, and the wallet's own two network-failure
// details): the entries the fixture records with "base": "2598fe4". The calls recorded in
// scripts/fixtures/i18n-p29m-golden.json are replayed here with Spanish active and compared with the same calls in
// English now.
// The texts these modules store, share or notify stay English in every language: the fired price alert (the inbox
// stores it), the proof's shareable text and its verify note, the stale-price marker (the gains report exports
// it), the plain network-failure description, and everything wallet/recovery.ts builds (it does not import the
// accessor; its screen-only sentences moved to wallet/recovery-text.ts).
let P29M_MUTANTS = 0;
let P29M_CAUGHT = 0;
function caughtM(name, wasCaught) {
  P29M_MUTANTS += 1;
  if (wasCaught) P29M_CAUGHT += 1;
  check(`mutant caught (slice p29-M): ${name}`, wasCaught);
}
// The size of slice p29-M's block: the ids recorded from 2598fe4, and how many are literals, templates and composites.
const P29M_COUNT = 63;
const P29M_KINDS = '24,22,17';
// Existing entries the slice reuses (migrated by an earlier step).
const P29M_REUSED = ['upgrade.statusUnknown', 'multisig.qr.partCaption', 'activity.time.minAgo', 'activity.time.hoursAgo', 'coldAa.requestCaption'];
const GOLDEN_M = JSON.parse(read('scripts/fixtures/i18n-p29m-golden.json'));
const P29M_MODULES = {
  'wallet/recovery.ts': M_REC, 'wallet/inheritance.ts': M_INH, 'wallet/approvals.ts': M_APR, 'wallet/subscriptions.ts': subsMod,
  'wallet/passkeys.ts': M_PK, 'wallet/cold-signing.ts': M_CS, 'wallet/cold-aa.ts': M_CA, 'wallet/proof.ts': M_PROOF, 'wallet/price-alerts.ts': M_PA,
};
// Golden cases whose text is the same in both languages: the stored fired-alert text, the status of a view without a
// state (it repeats the view's own text), and a single cold-signing caption (the screen translates it itself).
const sameInSpanishM = (c) => c.fn === 'firedAlertText' || (c.fn === 'takeoverStatusText' && c.args[0].state === null) ||
  ((c.fn === 'coldSignQrPartCaption' || c.fn === 'coldAaQrPartCaption') && c.args[c.args.length - 1] === 1);
{
  const P29M = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '2598fe4').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => P29M.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (String(x).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id].trim() !== '' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  check(`slice p29-M: ${P29M.length} ids recorded from 2598fe4 (${kinds[0]} literals, ${kinds[1]} templates, ${kinds[2]} composites), each with a Spanish draft that differs from the English and keeps its placeholders`,
    P29M.length === P29M_COUNT && kinds.join() === P29M_KINDS && P29M.every((id) => draftOk(en, es, id)), P29M.filter((id) => !draftOk(en, es, id)).join(', '));
  check('slice p29-M: the reused entries are in the table, are not among the slice\'s own, and were migrated by an earlier step',
    P29M_REUSED.every((id) => id in en && !P29M.includes(id) && MIGRATED_IDS.has(id)));
  // No id ends in a single common word (the pre-commit secret scan matched such a fixture line in slice p29-L).
  const COMMON_LAST = /^(subscription|permissions|policies|signer|account|grant|session|chain|owner|status|note|text|title|body|label)$/;
  check('slice p29-M: every id ends in a specific name, never a single common word', P29M.every((id) => !COMMON_LAST.test(id.split('.').pop())),
    P29M.filter((id) => COMMON_LAST.test(id.split('.').pop())).join(', '));
  const constantsOk = (table) => P29M_CONSTANT_SOURCES.every(([id]) => P29M.includes(id) && typeof P29M_CONSTANTS[id] === 'string' && P29M_CONSTANTS[id] === table[id]);
  check(`slice p29-M: the ${P29M_CONSTANT_SOURCES.length} entries shown from what endpoint-probe hands on (describeNetworkFailure's detail) equal what it hands on`, P29M_CONSTANT_SOURCES.length === 2 && constantsOk(en));
  const enSrcM = read('src/i18n/en.ts');
  const esSrcM = read('src/i18n/es.ts');
  const blockM = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN slice p29-M');
    const e = src.lastIndexOf('// ---- END slice p29-M ----');
    return b > 0 && e > b && b > src.lastIndexOf('// ---- END slice p29-L ----') &&
      P29M.every((id) => { const at = src.indexOf(`  '${id}':`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('slice p29-M: all of them in one delimited block at the end of each table, after the p29-L block', blockM(enSrcM) && blockM(esSrcM));

  // The recorded calls with Spanish active: every screen-only line comes out in Spanish (it differs from the same call
  // in English now, and keeps every address, amount, name and number of the recorded English), and the stored
  // fired-alert text stays English (the same as the call in English now).
  // The golden cases, replayed in English: every recorded call gives exactly the English recorded in the file.
  const goldenBad = await goldenProblems(GOLDEN_M.cases, P29M_MODULES);
  const fnsM = new Set(GOLDEN_M.cases.map((c) => `${c.module} ${c.fn}`));
  check(`slice p29-M: the golden cases (${GOLDEN_M.cases.length}, first recorded from the 2598fe4 modules): 14 functions give exactly the English recorded in i18n-p29m-golden.json`,
    GOLDEN_M.base === '2598fe4' && GOLDEN_M.cases.length === 97 && fnsM.size === 14 && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  const englishNowM = GOLDEN_M.cases.map((c) => P29M_MODULES[c.module][c.fn](...goldenArg(c.args)));
  const spanishCases = await (async () => {
    I.setActiveLanguage('es');
    try {
      return GOLDEN_M.cases.map((c) => ({ c, out: P29M_MODULES[c.module][c.fn](...goldenArg(c.args)) }));
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  const flat = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? [v.reason, v.signing, v.weaker, v.recovery].filter((x) => typeof x === 'string').join(' ') : '');
  // The parts that must survive translation: addresses, labels, amounts and every number of the English line.
  const kept = (english) => (english.match(/0x[0-9a-fA-F]{8,}|\$[0-9][0-9,.]*|\b(?:Alice|Bob|Carol|ETH|USDC|WETH|Base Sepolia|Ethereum Sepolia|app\.example(?::8443)?)\b|[0-9][0-9,.]*/g) ?? []);
  const spanishBad = spanishCases.filter(({ c, out }, i) => {
    const e = flat(englishNowM[i]);
    const s = flat(out);
    if (sameInSpanishM(c)) return s !== e;
    return s === e || !kept(flat(c.out)).every((k) => s.includes(k));
  });
  check('slice p29-M: with Spanish active every screen-only case comes out in Spanish and keeps every address, label, amount and number, while the stored fired-alert text and the untranslated captions stay as they were',
    spanishBad.length === 0 && spanishCases.length === GOLDEN_M.cases.length, spanishBad.slice(0, 2).map(({ c, out }) => `${c.fn}: ${goldenSer(out).slice(0, 160)}`).join('; '));
  // The security warnings, exact in Spanish (the drafts the report lists side by side with the English).
  const ex = (() => {
    I.setActiveLanguage('es');
    try {
      const pair = { guardians: [{ address: '0x1111111111111111111111111111111111111111', weight: 1 }, { address: '0x2222222222222222222222222222222222222222', weight: 1 }], threshold: 2, delaySeconds: 3600 };
      const g = M_REC.describeGuardianExposure(pair, GOLDEN_FNS.labelAll);
      return {
        g,
        heir: M_INH.describeHeirExposure({ guardians: [{ address: '0x1111111111111111111111111111111111111111', weight: 1 }], threshold: 1, delaySeconds: 600 }, GOLDEN_FNS.labelAll),
        takeover: M_INH.takeoverStatusText({ hash: '0x', newOwner: null, state: { status: 'approved', approvedWeight: 1, validAfter: 1_000_600, passed: true }, error: null, secondsUntilValid: null, canVeto: true, text: '' }, 1_000_000),
        proposal: M_REC.proposalStatusText({ status: 'approved', approvedWeight: 2, validAfter: 1_003_600, passed: true }, 2, 1_000_000),
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-M: in Spanish the guardian exposure warning keeps every condition ("UN SOLO guardián", "sin demora y sin veto", the names; "Son menos que los 2 guardianes", "cuenta dos veces", "Ningún ajuste"; the threshold and the veto during the delay)',
    ex.g.signing === 'UN SOLO guardián puede firmar mensajes como esta cuenta de inmediato, sin demora y sin veto: puede hacerlo cualquier guardián que tenga al menos la mitad del peso del umbral; aquí, Alice (0x1111111111111111111111111111111111111111), Bob (0x2222222222222222222222222222222222222222).' &&
      ex.g.weaker === 'Son menos que los 2 guardianes que tu umbral exige para una recuperación: el contrato de guardianes desplegado permite que la última firma repita a un firmante anterior, así que el miembro de mayor peso de un grupo cuenta dos veces. Ningún ajuste de la billetera puede cambiar esto.' &&
      ex.g.recovery === 'Reemplazar tu clave requiere 2 guardianes (umbral 2 de un peso total de 2). Primero los guardianes lo aprueban en la cadena; el cambio puede ejecutarse 1 h después y, hasta que se ejecute, puedes vetarlo desde esta billetera.',
    JSON.stringify(ex.g));
  check('slice p29-M: in Spanish the heir warning, the takeover status and the proposal status keep their meaning (alone, from the moment of install; approved, veto now; the unix time)',
    ex.heir === 'Tu heredero Alice (0x1111111111111111111111111111111111111111) puede, por sí solo, firmar mensajes como esta cuenta desde el momento en que se instala este conjunto.' &&
      ex.takeover === 'TOMA DE CONTROL APROBADA por tu heredero: puede ejecutarse dentro de 10 min. Vétala ahora si sigues aquí.' &&
      ex.proposal === 'APROBADA por los guardianes: puede ejecutarse dentro de 1 h (unix 1003600). Vétala ahora si no la pediste tú.',
    JSON.stringify(ex));

  // The texts that leave the screen stay English with Spanish active, and their builders do not use the accessor.
  const proof = { kind: 'smart-account', address: '0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F', message: 'x', messageHash: '0x01', signature: '0x02', network: { caip2: 'eip155:1', chainId: '1', name: 'Ethereum' }, deployed: false, erc6492: true, accountType: 'kernel-v3.3', createdAt: '2026-12-18T00:00:00.000Z' };
  const quote = { assetId: 'x', currency: 'usd', price: '1', provider: 'p', updatedAtMs: 1_000_000 - 11 * 60_000 };
  const offline = new TypeError('Network request failed');
  const answered = new Error('execution reverted: nope');
  const empty = new Error('');
  const leaving = () => [M_PROOF.formatProofText(proof), M_PROOF.proofVerifyNote(proof), M_PRICES.staleNoteFor(quote, 1_000_000), M_PRICES.describeAge(3 * 3_600_000),
    JSON.stringify(EP.describeNetworkFailure(offline, 'your NFTs')), JSON.stringify(EP.describeNetworkFailure(empty, 'your NFTs'))];
  const leavingEn = leaving();
  const leavingEs = (() => { I.setActiveLanguage('es'); try { return leaving(); } finally { I.setActiveLanguage('en'); } })();
  check('slice p29-M: the proof\'s shareable text and verify note, the stale-price marker and describeAge (the gains report), and the plain network-failure description stay English with Spanish active',
    leavingEs.join('\n') === leavingEn.join('\n') && leavingEn[2] === 'price from 11 min ago' && leavingEn[3] === '3 h ago');
  const paSrc = read('src/wallet/price-alerts.ts');
  const proofSrc = read('src/wallet/proof.ts');
  const pricesSrc = read('src/wallet/prices.ts');
  const epSrc = read('src/config/endpoint-probe.ts');
  const plain = (src, name) => { const b = fnBodyOf(src, name); return b !== '' && !/\b(?:t|tx|localize)\(/.test(b); };
  const firedPlain = (src) => plain(src, 'firedAlertText') && fnBodyOf(src, 'firedAlertText').includes('englishAlertRuleText(') && !/\balertRuleText\(/.test(fnBodyOf(src, 'firedAlertText'));
  check('slice p29-M: firedAlertText, formatProofText, proofVerifyNote, staleNoteFor, describeAge and describeNetworkFailure build no text through the accessor (the fired alert uses the English rule text)',
    firedPlain(paSrc) && plain(proofSrc, 'formatProofText') && plain(proofSrc, 'proofVerifyNote') && plain(pricesSrc, 'staleNoteFor') && plain(pricesSrc, 'describeAge') && plain(epSrc, 'describeNetworkFailure'));
  const mon = read('src/components/PriceAlertMonitor.tsx');
  check('…and the inbox still stores firedAlertText (so the stored text is that English one)', mon.includes('text: firedAlertText(f, at),'));

  // The screen form of a network failure: only the wallet's own two detail sentences are translated.
  const shown = (e) => EP.describeNetworkFailureShown(e, 'your NFTs');
  const shownEs = (() => { I.setActiveLanguage('es'); try { return [shown(offline), shown(answered), shown(empty)]; } finally { I.setActiveLanguage('en'); } })();
  check('slice p29-M: describeNetworkFailureShown is describeNetworkFailure in English, for no answer, an endpoint\'s text and an empty answer',
    [offline, answered, empty].every((e) => JSON.stringify(shown(e)) === JSON.stringify(EP.describeNetworkFailure(e, 'your NFTs'))) &&
      EP.describeNetworkFailure(offline, 'x').detail === en['network.failure.noAnswerSentence'] && EP.describeNetworkFailure(empty, 'x').detail === en['network.failure.endpointErrorAnswer']);
  check('…in Spanish the two wallet sentences are Spanish, while the endpoint\'s own text, the title and the technical line stay exactly as they were',
    shownEs[0].detail === es['network.failure.noAnswerSentence'] && shownEs[2].detail === es['network.failure.endpointErrorAnswer'] &&
      JSON.stringify(shownEs[1]) === JSON.stringify(EP.describeNetworkFailure(answered, 'your NFTs')) &&
      shownEs.every((d, i) => d.title === EP.describeNetworkFailure([offline, answered, empty][i], 'your NFTs').title && d.technical === EP.describeNetworkFailure([offline, answered, empty][i], 'your NFTs').technical));
  const connSrc = read('src/wallet/connectivity.ts');
  check('…and the screens\' describeNetworkError returns that screen form', /return describeNetworkFailureShown\(error, what\);/.test(connSrc) && !/describeNetworkFailure\(/.test(connSrc));

  // The age words of the price-alert status line: describeAge's exact English, Spanish through the table.
  const ages = Array.from({ length: 400 }, (_, i) => i * 17 * 60_000 + 1_234);
  check('slice p29-M: alertAgeText is describeAge in English for every age from a minute to about 4.7 days',
    ages.every((a) => M_PA.alertAgeText(a) === M_PRICES.describeAge(a)));
  const agesEs = (() => { I.setActiveLanguage('es'); try { return [M_PA.alertAgeText(5 * 60_000), M_PA.alertAgeText(3 * 3_600_000), M_PA.alertAgeText(3 * 86_400_000)]; } finally { I.setActiveLanguage('en'); } })();
  check('…and in Spanish "hace 5 min", "hace 3 h", "hace 3 días"', agesEs.join('|') === 'hace 5 min|hace 3 h|hace 3 días', agesEs.join('|'));

  // The sentences built outside the golden functions, rendered the old way beside the entry.
  const oldWatch = (h, m) => `Found takeover ${h} could not be added to the watch list: ${m}`;
  check('slice p29-M: the takeover check\'s note is the old template, and checkTakeoverAttempts builds it through the table',
    I.t('inherit.check.watchAddFailed', { proposal: '0xab', error: 'At most 20 proposals can be watched; remove one first.' }) === oldWatch('0xab', 'At most 20 proposals can be watched; remove one first.') &&
      read('src/wallet/inheritance.ts').includes("notes.push(t('inherit.check.watchAddFailed', { proposal: a.proposalHash, error: e instanceof Error ? e.message : String(e) }));"));
  const throwing = async () => { throw new Error('node down'); };
  const viewEn = await M_REC.readProposalView(throwing, '0x1111111111111111111111111111111111111111', { hash: '0x' + 'ab'.repeat(32), newOwner: null, addedAt: 0 }, 2, 0);
  I.setActiveLanguage('es');
  let viewEs;
  try {
    viewEs = await M_REC.readProposalView(throwing, '0x1111111111111111111111111111111111111111', { hash: '0x' + 'ab'.repeat(32), newOwner: null, addedAt: 0 }, 2, 0);
  } finally {
    I.setActiveLanguage('en');
  }
  check('slice p29-M: a proposal whose state cannot be read says "Status unknown: …" as before, and in Spanish "Estado desconocido: …" with the error\'s own text',
    viewEn.text === `Status unknown: ${viewEn.error}` && viewEs.text === `Estado desconocido: ${viewEs.error}` && viewEn.error === viewEs.error && viewEn.state === null);
  const apSrc = read('src/screens/ApprovalsScreen.tsx');
  const approvalsNotesOk = (src) => src.includes("notes.push(t('approvals.note.nftIndexerMissing'));") &&
    src.includes("t(fromNfts.spamSkipped === 1 ? 'approvals.note.spamCollectionSkipped' : 'approvals.note.spamCollectionsSkipped', {") &&
    src.includes("notes.push(t('approvals.note.firstGalleryPageOnly'));") &&
    src.includes("notes.push(t('approvals.note.nftListUnloaded', { detail: why.detail.replace(/\\.$/, '') }));") &&
    !/flagged as spam|first loaded page|NFT list could not be loaded/.test(src);
  check('slice p29-M: the Approvals screen builds its notes through the table (no English note left in the screen)', approvalsNotesOk(apSrc));
  const recSrcM = read('src/wallet/recovery.ts');
  const recTextSrc = read('src/wallet/recovery-text.ts');
  const recSplitOk = (rec, txt) => !/from '\.\.\/i18n/.test(rec) && /import \{ t \} from '\.\.\/i18n\/index\.ts';/.test(txt) && !/from '\.\/recovery\.ts'/.test(txt) &&
    ['describeGuardianExposure', 'proposalStatusText', 'formatDuration'].every((n) => fnBodyOf(txt, n) !== '' && fnBodyOf(rec, n) === '');
  check('slice p29-M: the screen-only guardian sentences live in recovery-text.ts (which imports the accessor and not recovery.ts); recovery.ts re-exports them and still imports no accessor',
    recSplitOk(recSrcM, recTextSrc) && M_REC.describeGuardianExposure === (await import('../src/wallet/recovery-text.ts')).describeGuardianExposure);
  // In Spanish, the reused entries read as the screens around them do.
  const reusedEs = (() => {
    I.setActiveLanguage('es');
    try {
      return [M_CS.coldSignQrPartCaption('Unsigned transaction for the off-line signer', 1, 3), M_CA.coldAaQrPartCaption(0, 2), M_PK.passkeyStatusText({ kind: 'unknown', reason: 'fetch failed' }),
        subsMod.permissionIdAtStartNote('Start subscription'), I.localize('Unsigned transaction for the off-line signer')];
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-M: in Spanish the part captions, the unknown passkey status and the permission-id line name the Spanish button and caption',
    reusedEs[0] === 'Transacción sin firmar para el firmante sin conexión: parte 2 de 3' && reusedEs[1] === 'Solicitud de firma de la cuenta inteligente: parte 1 de 2' &&
      reusedEs[2] === 'Estado desconocido: fetch failed' && reusedEs[3].includes(`cuando tocas ${es['sessions.startSubscription']}.`) && reusedEs[4] === es['coldSign.qr.unsignedCaption'], reusedEs.join(' | '));

  // Mutants.
  const esMissingM = { ...es };
  delete esMissingM['inherit.exposure.oneHeirAloneCanSign'];
  caughtM('a p29-M Spanish draft missing (the heir warning)', !P29M.every((id) => draftOk(en, esMissingM, id)));
  caughtM('a p29-M Spanish template that dropped its placeholder (the names of the guardians who can sign alone)',
    !P29M.every((id) => draftOk(en, { ...es, 'recovery.exposure.signingOneGuardian': es['recovery.exposure.signingOneGuardian'].replace('{names}', '') }, id)));
  caughtM('a loose entry after the p29-M block', !blockM(enSrcM.replace('  // ---- END slice p29-M ----\n', "  // ---- END slice p29-M ----\n  'x.loose': 'Loose',\n")));
  caughtM('a p29-L block that ends after the p29-M block begins', !blockM(esSrcM.replace('  // ---- END slice p29-M ----\n', '  // ---- END slice p29-L ----\n  // ---- END slice p29-M ----\n')));
  caughtM('the fired alert built with the translated rule text (the inbox would store Spanish)',
    !firedPlain(paSrc.replace('`Price alert: ${englishAlertRuleText(', '`Price alert: ${alertRuleText(')));
  caughtM('the proof\'s shareable text built through the accessor', !plain(proofSrc.replace("'Proof of address ownership',", "t('proof.yourProof'),"), 'formatProofText'));
  caughtM('the Approvals screen\'s spam note restored as an English template',
    !approvalsNotesOk(apSrc.replace("t(fromNfts.spamSkipped === 1 ? 'approvals.note.spamCollectionSkipped' : 'approvals.note.spamCollectionsSkipped', {", '`${fromNfts.spamSkipped} collections flagged as spam` || ({')));
  caughtM('recovery.ts importing the accessor again', !recSplitOk(`import { t } from '../i18n/index.ts';\n${recSrcM}`, recTextSrc));
  caughtM('a sentence handed on by endpoint-probe changed while its entry stayed', !constantsOk({ ...en, [P29M_CONSTANT_SOURCES[0][0]]: `${en[P29M_CONSTANT_SOURCES[0][0]]} ` }));
  const driftedGolden = GOLDEN_M.cases.find((c) => c.fn === 'takeoverCoverageText');
  caughtM('a module whose English differs from i18n-p29m-golden.json (a golden case one character off)', (await goldenProblems([{ ...driftedGolden, out: `${driftedGolden.out}x` }], P29M_MODULES)).length === 1);
  caughtM('a Spanish case that lost an address (the sign-in naming another account)', (() => {
    const c = GOLDEN_M.cases.find((x) => x.fn === 'screenProofChallenge' && /names the account/.test(x.out.reason));
    const s = es['proof.refuse.siweOtherAccount'].replace('{named}', 'otra cuenta');
    const out = I.fill(s, { signer: c.args[1].signer });
    return !kept(c.out.reason).every((k) => out.includes(k));
  })());
}
check(`slice p29-M: at least five mutants of its own, all caught (${P29M_CAUGHT} of ${P29M_MUTANTS})`, P29M_MUTANTS >= 5 && P29M_CAUGHT === P29M_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: slice p29-N (phase 29 item 5, the Spanish sweep, fourth part)');
// ---------------------------------------------------------------------------
// Slice p29-N moved through the tables the English that the device pass p29-emu2 still saw: the App.tsx header titles
// and three screens' own titles, the warnings and notes built inside wallet modules (Approvals and Risk overview, the
// risk card, the multisig message-signing refusal, the Pimlico choice, the Lido line, the Upgrade explanation, the
// Inheritance bullets, the passkey gate, the Dogecoin endpoint note, the in-app browser's residual risks), the Review's
// balance-change lines, the session cards' status lines, the Activity export note, the note field, and the pinned
// literals the pass saw in English: the entries the fixture records with "base": "15500d2". The calls recorded in
// scripts/fixtures/i18n-p29n-golden.json are replayed here with Spanish active and compared with the same calls in
// English now. What leaves the screen stays English: the stored one-line summaries and
// record labels of subscriptions, recurring payments and swaps, the due state's reasons (other English sentences
// build on them), the engine's multisig refusal that aa.ts throws, the constant cold-signing.ts keeps for a script's
// error message (COLD_SIGN_QR_TOO_LARGE), and the multisig shape label (it is part of shared texts).
let P29N_MUTANTS = 0;
let P29N_CAUGHT = 0;
function caughtN(name, wasCaught) {
  P29N_MUTANTS += 1;
  if (wasCaught) P29N_CAUGHT += 1;
  check(`mutant caught (slice p29-N): ${name}`, wasCaught);
}
const P29N_COUNT = 166;
const P29N_KINDS = '76,41,49';
const GOLDEN_N = JSON.parse(read('scripts/fixtures/i18n-p29n-golden.json'));
const P29N_MODULES = {
  'wallet/approvals.ts': M_APR, 'wallet/risk.ts': RISKM, 'wallet/multisig.ts': MS, 'wallet/token-gas.ts': TGM, 'wallet/staking.ts': STK,
  'wallet/simulation.ts': SIMM, 'wallet/sessions.ts': sessionsMod, 'wallet/subscriptions.ts': subsMod, 'wallet/recurring.ts': recMod,
  'wallet/dca.ts': dcaMod, 'wallet/notes.ts': await import('../src/wallet/notes.ts'),
};
// Golden cases whose answer has no text in either language: no refusal to report, no Lido line off Lido's networks,
// and no key line for a record that is not a subscription.
const sameInSpanishN = (c) => (c.fn === 'refusedNote' || c.fn === 'lidoHonestyLine' || c.fn === 'subscriptionKeyStatusText') && (c.out === null || c.out === '');
{
  const P29N = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '15500d2').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => P29N.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (String(x).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id].trim() !== '' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  check(`slice p29-N: ${P29N.length} ids recorded from 15500d2 (${kinds[0]} literals, ${kinds[1]} templates, ${kinds[2]} composites), each with a Spanish draft that differs from the English and keeps its placeholders`,
    P29N.length === P29N_COUNT && kinds.join() === P29N_KINDS && P29N.every((id) => draftOk(en, es, id)), P29N.filter((id) => !draftOk(en, es, id)).join(', '));
  const twoWords = (id) => /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(id.split('.').pop());
  check('slice p29-N: the last segment of every id is at least two camelCase words', P29N.every(twoWords), P29N.filter((id) => !twoWords(id)).join(', '));
  const constantsOk = (table) => P29N_CONSTANT_SOURCES.every(([id]) => P29N.includes(id) && typeof P29N_CONSTANTS[id] === 'string' && P29N_CONSTANTS[id] === table[id]) &&
    ['passkey.gate.deviceUnsupported', 'settings.endpoint.dogecoinNoKeyless'].every((id) => P29N_CONSTANTS[id] === table[id]);
  check(`slice p29-N: the ${P29N_CONSTANT_SOURCES.length + 2} entries shown from an exported constant (or a module's fixed answer) equal it`, constantsOk(en));
  const enSrcN = read('src/i18n/en.ts');
  const esSrcN = read('src/i18n/es.ts');
  const blockN = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN slice p29-N');
    const e = src.lastIndexOf('// ---- END slice p29-N ----');
    return b > 0 && e > b && b > src.lastIndexOf('// ---- END slice p29-M ----') &&
      P29N.every((id) => { const at = src.indexOf(`  '${id}':`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('slice p29-N: all of them in one delimited block at the end of each table, after the p29-M block', blockN(enSrcN) && blockN(esSrcN));

  // The recorded calls with Spanish active: every line comes out in Spanish (it differs from the same call in English
  // now) and keeps every address, amount and number of the recorded English.
  // The golden cases, replayed in English: every recorded call gives exactly the English recorded in the file.
  const goldenBad = await goldenProblems(GOLDEN_N.cases, P29N_MODULES);
  const fnsN = new Set(GOLDEN_N.cases.map((c) => `${c.module} ${c.fn}`));
  check(`slice p29-N: the golden cases (${GOLDEN_N.cases.length}, first recorded from the 15500d2 modules): ${fnsN.size} functions give exactly the English recorded in i18n-p29n-golden.json`,
    GOLDEN_N.base === '15500d2' && GOLDEN_N.cases.length === 185 && fnsN.size === 33 && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  const englishNowN = GOLDEN_N.cases.map((c) => P29N_MODULES[c.module][c.fn](...goldenArg(c.args)));
  const spanishCases = (() => {
    I.setActiveLanguage('es');
    try {
      return GOLDEN_N.cases.map((c) => ({ c, out: P29N_MODULES[c.module][c.fn](...goldenArg(c.args)) }));
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  const flat = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(flat).join(' | ') : v && typeof v === 'object' ? [v.text, v.note].filter((x) => typeof x === 'string').join(' ') : '');
  const kept = (english) => (english.match(/0x[0-9a-fA-F]{8,}|0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}|\b(?:ETH|USDC|stETH|PEPE|Pimlico|Lido|Sepolia|Hoodi|Base Sepolia|Arbitrum Sepolia|OP Sepolia)\b|[0-9][0-9,.]*/g) ?? []);
  const spanishBad = spanishCases.filter(({ c, out }, i) => {
    const e = flat(englishNowN[i]);
    const s = flat(out);
    if (sameInSpanishN(c)) return s !== e;
    return s === e || !kept(flat(c.out)).every((k) => s.includes(k));
  });
  check('slice p29-N: with Spanish active every golden case comes out in Spanish and keeps every address, amount, symbol and number (the empty answers stay empty)',
    spanishBad.length === 0 && spanishCases.length === GOLDEN_N.cases.length, spanishBad.slice(0, 2).map(({ c, out }) => `${c.fn}: ${goldenSer(out).slice(0, 160)}`).join('; '));

  // Warnings, exact in Spanish (the drafts the report lists beside the English).
  const ME = '0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F';
  const SPENDER = '0x1111111111111111111111111111111111111111';
  const USDC_SEP = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const exN = (() => {
    I.setActiveLanguage('es');
    try {
      return {
        refusal: MS.multisigFeatureRefusal('message-signing'),
        upgrade: P29N_DEL.upgradeExplanationText(),
        refused: M_APR.refusedNote({ refused: { fromBlock: 100n, toBlock: 200n } }),
        choice: TGM.erc7677ChoiceHint('Pimlico'),
        preview: SIMM.describeAssetChanges([
          { type: 'erc20-approval', callIndex: 0, token: USDC_SEP, owner: ME, spender: SPENDER, amount: 1n, unlimited: true },
          { type: 'approval-for-all', callIndex: 0, token: '0x9999999999999999999999999999999999999999', owner: ME, operator: SPENDER, approved: true },
        ], { [USDC_SEP.toLowerCase()]: { symbol: 'USDC', decimals: 6, tracked: true } }, { nativeSymbol: 'test ETH', hidden: false }).map((l) => l.text),
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-N: in Spanish the multisig refusal keeps "no puede firmar mensajes, inicios de sesión ni permisos de tokens" and why (one signer repeating a signature)',
    exN.refusal === 'Una cuenta de firma múltiple no puede firmar mensajes, inicios de sesión ni permisos de tokens en esta billetera. El módulo de firmantes en el que se basa comprueba el umbral de firmas antes de comprobar el orden de los firmantes, así que un solo firmante podría superar la comprobación de mensajes de la cuenta repitiendo una firma. Por eso no se ofrece la firma de mensajes para las cuentas de firma múltiple; usa una cuenta normal para los inicios de sesión y los permisos.', exN.refusal);
  check('slice p29-N: in Spanish the Approvals refusal keeps the block range and "NO se muestran", the Pimlico choice keeps who sets the rate, signs and can decline, and the Upgrade explanation keeps the contract and "en cualquier momento"',
    exN.refused === 'Este punto de conexión RPC se negó a buscar en bloques más antiguos (100–200). Las aprobaciones concedidas antes del rango buscado NO se muestran. Los puntos de conexión públicos gratuitos solo guardan los registros recientes; un punto de conexión con historial completo (Ajustes → Redes → Puntos de conexión de red) puede buscar más atrás.' &&
      exN.choice === 'El paymaster de tokens de Pimlico paga el gas y, a cambio, toma USDC de tu cuenta inteligente. Es un servicio con permisos: Pimlico fija la tasa, debe firmar cada operación y puede rechazarla. La pantalla de confirmación muestra lo máximo que puede tomar antes de que apruebes; ETH sigue siendo la opción predeterminada.' &&
      exN.upgrade === `Tu dirección sigue siendo la misma. Tu cuenta ejecutará el código de ZeroDev Kernel v3.3 (contrato ${P29N_DEL.WALLET_7702_DELEGATE.slice(0, 6)}…${P29N_DEL.WALLET_7702_DELEGATE.slice(-4)}), que permite agrupar llamadas, el gas patrocinado y, más adelante, las claves de sesión. Tu frase de recuperación lo sigue controlando todo. Puedes deshacerlo en cualquier momento.`,
    JSON.stringify([exN.refused, exN.upgrade]));
  check('slice p29-N: in Spanish the Review keeps an unlimited approval and an all-NFTs approval in capitals ("ILIMITADA", "TODOS")',
    exN.preview.join(' | ') === 'Aprobación: 0x1111…1111 puede gastar una cantidad ILIMITADA de USDC | Aprobación: 0x1111…1111 puede transferir TODOS tus NFT de 0x9999…9999', exN.preview.join(' | '));

  // What leaves the screen stays English with Spanish active.
  const leaving = () => [
    subsMod.subscriptionNames('', '0x000000000000000000000000000000000000bEEF', null).recordLabel, recMod.recurringNames('', '0x000000000000000000000000000000000000bEEF', null).recordLabel,
    M_CS.COLD_SIGN_QR_TOO_LARGE, TGM.erc7677PaymasterName('Pimlico'), MS.multisigShapeLabel({ signers: [{ weight: 1 }, { weight: 1 }, { weight: 1 }], threshold: 2 }), SIMM.ENS_NAME_TOKEN_PHRASE,
  ];
  const leavingEn = leaving();
  const leavingEs = (() => { I.setActiveLanguage('es'); try { return leaving(); } finally { I.setActiveLanguage('en'); } })();
  check('slice p29-N: the stored record labels, the cold-signing constant kept for a script, the paymaster name, the shared multisig shape label and the ENS phrase constant stay English with Spanish active',
    leavingEs.join('\n') === leavingEn.join('\n') && leavingEn[0] === 'Subscription to 0x0000…bEEF' && leavingEn[4] === '2-of-3', leavingEn.join(' | '));
  const recSrcN = read('src/wallet/recurring.ts');
  const dcaSrcN = read('src/wallet/dca.ts');
  const reasonsPlain = (src) => !/kind: 'not-ready', reason: (?:t|tx|localize)\(/.test(src) && src.includes("    case 'not-ready':\n      // The due state keeps its English reason (other sentences build on it); the card line is localized.\n      lines.push(localize(due.reason));");
  check('slice p29-N: the due state keeps its English reasons, and only the card line localizes them (recurring payments and swaps)', reasonsPlain(recSrcN) && reasonsPlain(dcaSrcN));
  const unknownShared = (src) => src.includes("const line = t('sessions.status.unknownReason', { reason: due.reason });") && src.includes('if (line !== shownStatus) lines.push(line);');
  check('slice p29-N: the card\'s "Status unknown" line comes from the same entry as sessionStatusText, so it is still not repeated in Spanish',
    unknownShared(recSrcN) && unknownShared(dcaSrcN) && (() => {
      I.setActiveLanguage('es');
      try {
        const shown = sessionsMod.sessionStatusText({ kind: 'unknown', reason: 'x' });
        return recMod.recurringStatusLines({}, { kind: 'unknown', reason: 'x' }, 'ETH', shown).length === 0 && dcaMod.dcaStatusLines({}, { kind: 'unknown', reason: 'x' }, 'ETH', shown).length === 0 && shown === 'Estado desconocido: x';
      } finally {
        I.setActiveLanguage('en');
      }
    })());

  // The screens that render the moved texts.
  const screens = {
    app: read('App.tsx'), sw: read('src/components/AccountSwitcher.tsx'), note: read('src/components/TransactionNoteField.tsx'), mv: read('src/screens/MultisigViews.tsx'),
    inh: read('src/screens/InheritanceScreen.tsx'), set: readScreen(appSource, 'Settings', 'ScrollView'), up: read('src/screens/UpgradeAccountScreen.tsx'),
    conn: read('src/screens/ConnectionsScreen.tsx'), cold: read('src/screens/ColdSignScreen.tsx'), br: read('src/screens/BrowserScreen.tsx'), sim: read('src/wallet/simulation.ts'),
  };
  // Slice p29-Q added a 27th, the Contacts title (checked in its own section and by check-i18n-coverage), so the count of
  // the 26 titles this slice moved is taken without it.
  // The sub-screens of the Settings index, added later, are not titles this slice moved either. Each is taken out by
  // its route name, where it must be registered exactly once with a title through tx() of an English entry; a twelfth
  // Settings route, a missing one, or one titled by a bare literal makes the count fail here by itself.
  const SETTINGS_SUB_ROUTES = ['SettingsAccounts', 'SettingsPrivacy', 'SettingsNetworks', 'SettingsSmartAccount', 'SettingsConnections',
    'SettingsTokens', 'SettingsPrices', 'SettingsLanguage', 'SettingsReadiness', 'SettingsDeveloper', 'SettingsDanger'];
  const englishTexts = new Set(Object.values(en));
  const withoutSettingsSubTitles = (app) => {
    if ((app.match(/<Stack\.Screen name="Settings[A-Z]\w*"/g) ?? []).length !== SETTINGS_SUB_ROUTES.length) return null;
    let out = app;
    for (const route of SETTINGS_SUB_ROUTES) {
      const found = [...out.matchAll(new RegExp(`<Stack\\.Screen name="${route}" component=\\{\\w+\\} options=\\{\\{ title: tx\\('([^']*)'\\) \\}\\} />`, 'g'))];
      if (found.length !== 1 || !englishTexts.has(found[0][1])) return null;
      out = out.replace(found[0][0], found[0][0].replace(` options={{ title: tx('${found[0][1]}') }}`, ''));
    }
    return out;
  };
  const screensOk = (s) => withoutSettingsSubTitles(s.app) !== null &&
    (withoutSettingsSubTitles(s.app).replace(" options={{ title: tx('Contacts') }}", '').match(/options=\{\{ title: tx\('/g) ?? []).length === 26 &&
    s.sw.includes("{anyMultisig ? ` ${t('settings.multisig.listHint')}` : ''}") && s.sw.includes("{t('switcher.scroll.moreBelow')}") &&
    s.note.includes('<T>Note (private, this phone only)</T>') && s.note.includes("{t('activity.note.privacy')}") &&
    s.mv.includes('{localize(MULTISIG_ERC1271_REFUSAL)}') && (s.inh.match(/• \{localize\(line\)\}/g) ?? []).length === 3 && s.inh.includes("setOptions({ title: t('readiness.inheritance.title') })") &&
    (s.set.match(/\{localize\(network\.note\)\}/g) ?? []).length === 2 && s.up.includes('{upgradeExplanationText()}') &&
    s.conn.includes('setOptions({ title: localize(CONNECTIONS_SCREEN_TITLE) })') && s.conn.includes('<T>Connect a dApp with WalletConnect</T>') && s.conn.includes('<T>WalletConnect connections</T>') &&
    s.cold.includes("setOptions({ title: t('home.link.coldSign') })") &&
    s.br.includes("t('browser.title.appsOnNetwork', { network: describeChain(evmChain.caip2) })") && s.br.includes("t('browser.site.openSite', { name: s.name })") &&
    s.sim.includes('const extra = note ? { note: localize(note) } : {};');
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: slice p29-N: the screens render the moved texts through the accessor (26 App.tsx titles, three screen titles, the switcher\'s two hints, the note field, the multisig refusal, the Inheritance bullets, the Dogecoin note, the Upgrade explanation, the Apps header and site buttons, the rebasing note)',
    screensOk(screens));

  // Mutants.
  const esMissingN = { ...es };
  delete esMissingN['multisig.refusal.messageSigningOff'];
  caughtN('a p29-N Spanish draft missing (the multisig refusal)', !P29N.every((id) => draftOk(en, esMissingN, id)));
  caughtN('a p29-N Spanish template that dropped its placeholder (the spender of an unlimited approval)',
    !P29N.every((id) => draftOk(en, { ...es, 'preview.approval.spendUnlimited': es['preview.approval.spendUnlimited'].replace('{spender}', 'alguien') }, id)));
  caughtN('a loose entry after the p29-N block', !blockN(enSrcN.replace('  // ---- END slice p29-N ----\n', "  // ---- END slice p29-N ----\n  'x.loose': 'Loose',\n")));
  caughtN('a Spanish case that lost an address (the spender of an approval)', (() => {
    const c = GOLDEN_N.cases.find((x) => x.fn === 'describeAssetChanges');
    const line = c.out.find((l) => l.text.startsWith('Approval: ') && l.text.includes('UNLIMITED'));
    return !kept(line.text).every((k) => I.fill(es['preview.approval.spendUnlimited'], { spender: 'alguien', token: 'USDC' }).includes(k));
  })());
  caughtN('a due-state reason built through the accessor (other English sentences build on it)',
    !reasonsPlain(recSrcN.replace("return { kind: 'not-ready', reason: 'The set-up was refused or reverted.' };", "return { kind: 'not-ready', reason: t('recurring.notReady.setupRefused') };")));
  caughtN('the card\'s "Status unknown" line built from its own English again (it would repeat the shown status in Spanish)',
    !unknownShared(dcaSrcN.replace("const line = t('sessions.status.unknownReason', { reason: due.reason });", 'const line = `Status unknown: ${due.reason}`;')));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  caughtN('wiring: an App.tsx title restored as a bare literal', !screensOk({ ...screens, app: screens.app.replace("options={{ title: tx('Price alerts') }}", "options={{ title: 'Price alerts' }}") }));
  caughtN('wiring: a Settings sub-screen\'s title made a bare literal (Danger zone)', !screensOk({ ...screens, app: screens.app.replace("options={{ title: tx('Danger zone') }}", "options={{ title: 'Danger zone' }}") }));
  caughtN('an exported constant changed while its entry stayed', !constantsOk({ ...en, [P29N_CONSTANT_SOURCES[0][0]]: `${en[P29N_CONSTANT_SOURCES[0][0]]} ` }));
  const driftedGolden = GOLDEN_N.cases.find((c) => c.fn === 'activityExportNote');
  caughtN('a module whose English differs from i18n-p29n-golden.json (a golden case one character off)', (await goldenProblems([{ ...driftedGolden, out: `${driftedGolden.out}x` }], P29N_MODULES)).length === 1);
}
check(`slice p29-N: at least five mutants of its own, all caught (${P29N_CAUGHT} of ${P29N_MUTANTS})`, P29N_MUTANTS >= 5 && P29N_CAUGHT === P29N_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: slice p29-P (phase 29 item 5, the Spanish sweep, fifth part)');
// ---------------------------------------------------------------------------
// Slice p29-P moved through the tables the Portfolio screen's lines (the spoken totals and rows, the "not complete"
// lines, the price-source line, the counted note), the subscription and recurring-swap forms' presets, fee hints, the
// Glamsterdam set-up note and the custom-period sentences, the Tokens test-network sentence, the NFT owner sentence
// and image placeholders, the price-alert field and its "already past" note, the cold-signing QR progress lines, the
// Staking holder line, balance notes, statement intros and buttons, the Bridge trust statements (each tied to the
// engine's constant by equality), the Apps site texts, the switcher's watch-only label and the Settings WalletConnect
// list of test networks: the entries the fixture records with "base": "9dbc218". The calls recorded in
// scripts/fixtures/i18n-p29p-golden.json are replayed here with Spanish active and compared with the same calls in
// English now. What leaves the screen or feeds other English stays English: listText, staleNoteFor and describeAge
// (the gains report and the stored fired-alert text), the stored preset list (its labels are translated by the form
// buttons that draw them), the stored alert record, testNetworkLabelsOr (the WalletConnect text a dApp sees), and the
// protocols' own quoted sentences and source titles on the Staking screen.
let P29P_MUTANTS = 0;
let P29P_CAUGHT = 0;
function caughtP29P(name, wasCaught) {
  P29P_MUTANTS += 1;
  if (wasCaught) P29P_CAUGHT += 1;
  check(`mutant caught (slice p29-P): ${name}`, wasCaught);
}
const P29P_COUNT = 90;
const P29P_KINDS = '42,32,16';
const GOLDEN_P = JSON.parse(read('scripts/fixtures/i18n-p29p-golden.json'));
const P29P_MODULES = {
  'wallet/portfolio.ts': P29P_PF, 'wallet/prices.ts': M_PRICES, 'wallet/subscriptions.ts': subsMod, 'wallet/dca.ts': dcaMod, 'wallet/tokens.ts': P29P_TOK,
  'wallet/watch-only.ts': wo, 'wallet/price-alerts.ts': M_PA, 'wallet/cold-signing.ts': M_CS, 'wallet/staking.ts': STK, 'wallet/walletconnect.ts': wcm,
};
// Golden cases whose answer is the same in both languages: the functions that stay English, the empty answers, a
// priced value (only a figure), and an alert set without an "already past" note (the stored record alone).
const P29P_STAYS_ENGLISH = ['listText', 'staleNoteFor', 'describeAge', 'subscriptionPeriodPresets', 'testNetworkLabelsOr'];
const sameInSpanishP = (c) => P29P_STAYS_ENGLISH.includes(c.fn) || (c.fn === 'portfolioGapLines' && c.out.length === 0) ||
  (c.fn === 'portfolioPriceSourceLine' && c.out === null) || (c.fn === 'valueText' && c.out.startsWith('≈')) || (c.fn === 'addAlert' && c.out.result.note === null);
{
  const P29P = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '9dbc218').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => P29P.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (String(x).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id].trim() !== '' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  check(`slice p29-P: ${P29P.length} ids recorded from 9dbc218 (${kinds[0]} literals, ${kinds[1]} templates, ${kinds[2]} composites), each with a Spanish draft that differs from the English and keeps its placeholders`,
    P29P.length === P29P_COUNT && kinds.join() === P29P_KINDS && P29P.every((id) => draftOk(en, es, id)), P29P.filter((id) => !draftOk(en, es, id)).join(', '));
  const twoWords = (id) => /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(id.split('.').pop());
  check('slice p29-P: the last segment of every id is at least two camelCase words', P29P.every(twoWords), P29P.filter((id) => !twoWords(id)).join(', '));
  const constantsOk = (table) => P29P_CONSTANT_SOURCES.every(([id, v]) => P29P.includes(id) && typeof v === 'string' && v === table[id]);
  check(`slice p29-P: the ${P29P_CONSTANT_SOURCES.length} entries shown from an exported value (the six engine trust statements, the two Staking intros, the four Apps site texts, three presets) equal it`, constantsOk(en));
  check('slice p29-P: the Bridge screens\' BRIDGE_TRUST is the engine\'s own two statements (so the equalities above tie each entry to the engine\'s words)',
    BRM.BRIDGE_TRUST[P29P_ENGINE.LAYERZERO_OFT_PROVIDER_ID] === P29P_LZ && BRM.BRIDGE_TRUST[P29P_ENGINE.CCTP_V2_PROVIDER_ID] === P29P_CCTP &&
    Object.keys(BRM.BRIDGE_TRUST).length === 2);
  const enSrcP = read('src/i18n/en.ts');
  const esSrcP = read('src/i18n/es.ts');
  const blockP = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN slice p29-P');
    const e = src.lastIndexOf('// ---- END slice p29-P ----');
    return b > 0 && e > b && b > src.lastIndexOf('// ---- END slice p29-N ----') &&
      P29P.every((id) => { const at = src.indexOf(`  '${id}':`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('slice p29-P: all of them in one delimited block at the end of each table, after the p29-N block', blockP(enSrcP) && blockP(esSrcP));

  // The recorded calls with Spanish active: every line comes out in Spanish (it differs from the same call in English
  // now) and keeps every address, amount, symbol and number of the recorded English; the functions that stay English
  // give exactly what the same call gives in English now.
  // The golden cases, replayed in English: every recorded call gives exactly the English recorded in the file.
  const goldenBad = await goldenProblems(GOLDEN_P.cases, P29P_MODULES);
  const fnsP = new Set(GOLDEN_P.cases.map((c) => `${c.module} ${c.fn}`));
  check(`slice p29-P: the golden cases (${GOLDEN_P.cases.length}, first recorded from the 9dbc218 modules): ${fnsP.size} functions give exactly the English recorded in i18n-p29p-golden.json`,
    GOLDEN_P.base === '9dbc218' && GOLDEN_P.cases.length === 110 && fnsP.size === 21 && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  const englishNowP = GOLDEN_P.cases.map((c) => P29P_MODULES[c.module][c.fn](...goldenArg(c.args)));
  const spanishCases = (() => {
    I.setActiveLanguage('es');
    try {
      return GOLDEN_P.cases.map((c) => ({ c, out: P29P_MODULES[c.module][c.fn](...goldenArg(c.args)) }));
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  const flatP = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(flatP).join(' | ') : v && typeof v === 'object' ? Object.values(v).map(flatP).join(' | ') : String(v));
  const keptP = (english) => (english.match(/0x[0-9a-fA-F]{8,}|\b(?:test ETH|ETH|USDC|EURC|BTC|PEPE|XYZ|stETH|CoinGecko|Sepolia|Glamsterdam|EntryPoint|Account [0-9]|Multisig [0-9] \(2-of-3\))\b|\$?[0-9][0-9,.]*[0-9]|[0-9]/g) ?? []);
  const spanishBad = spanishCases.filter(({ c, out }, i) => {
    const e = flatP(englishNowP[i]);
    const s = flatP(out);
    if (sameInSpanishP(c)) return s !== e;
    return s === e || !keptP(flatP(c.out)).every((k) => s.includes(k));
  });
  check('slice p29-P: with Spanish active every golden case comes out in Spanish and keeps every address, amount, symbol and number (the functions that stay English, the empty answers and the bare figures stay exactly as they are)',
    spanishBad.length === 0 && spanishCases.length === GOLDEN_P.cases.length && spanishCases.filter(({ c }) => sameInSpanishP(c)).length === 13,
    spanishBad.slice(0, 2).map(({ c, out }) => `${c.fn}: ${goldenSer(out).slice(0, 160)}`).join('; '));
  // The alert record that addAlert stores is the same in both languages; only the note shown once differs.
  const storedSame = spanishCases.map((x, i) => ({ ...x, english: englishNowP[i] })).filter(({ c }) => c.fn === 'addAlert')
    .every(({ out, english }) => goldenSer(out.book) === goldenSer(english.book) && goldenSer(out.result.alert) === goldenSer(english.result.alert));
  check('slice p29-P: the price-alert record addAlert stores is byte for byte the same with Spanish active (only the note it shows once is in Spanish)', storedSame);

  // Warnings, exact in Spanish (the drafts the report lists beside the English).
  const NOWP = 1_800_000_000_000;
  const quoteP = { assetId: 'eip155:1/slip44:60', currency: 'usd', price: '2500', provider: 'coingecko', updatedAtMs: NOWP - 30_000, fetchedAtMs: NOWP - 10_000 };
  const exP = (() => {
    I.setActiveLanguage('es');
    try {
      return {
        setup: dcaMod.dcaSetupCostNote(2_310_000_000n, 'test ETH'),
        dcaNode: dcaMod.dcaFeeBudgetSuggestionHint('node'),
        subsNode: subsMod.feeBudgetSuggestionHint('node'),
        above: M_PA.addAlert({ watchlist: [], alerts: [], nextId: 1, damaged: false }, { assetId: 'eip155:1/slip44:60', direction: 'above', threshold: '2000', quote: quoteP, nowMs: NOWP }).result.note,
        trust: [P29P_LZ.verification, P29P_LZ.control, P29P_LZ.refundRule, P29P_CCTP.verification, P29P_CCTP.control, P29P_CCTP.refundRule].map((x) => I.localize(x)),
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-P: in Spanish the recurring-swap set-up note keeps the recorded figures, the date and today\'s fee, gas, cost and reservation',
    exP.setup === 'Configurar un intercambio recurrente es caro en Sepolia desde su actualización Glamsterdam, porque la configuración escribe siete reglas de llamada en almacenamiento nuevo. La que se configuró el 2026-10-11 usó 7,015,028 de gas (unos 0.0081 ETH a unos 1.155 gwei), y el bundler se negó incluso a estimarla hasta que la cuenta inteligente tuvo unos 0.012 ETH (saldo más depósito en la EntryPoint). Con la comisión con la que esta billetera firma hoy (2.31 gwei por unidad de gas), 7,015,028 de gas equivalen a unos 0.01620471468 test ETH, y la reserva del bundler, de unos 8,000,000 de gas, equivale a unos 0.01848 test ETH.', exP.setup);
  check('slice p29-P: in Spanish the node-fee suggestions keep that the bundler\'s fee "puede ser mucho más alta" (swaps and payments)',
    exP.dcaNode === 'Sugerido a partir de la comisión actual del nodo de la red, porque no se pudo leer la comisión del bundler; los intercambios se firman con la comisión del bundler, que puede ser mucho más alta. Sigue el número de intercambios de arriba hasta que escribas tu propia cifra.' &&
      exP.subsNode === 'Sugerido a partir de la comisión actual del nodo de la red, porque no se pudo leer la comisión del bundler; los pagos se firman con la comisión del bundler, que puede ser mucho más alta. Sigue el número de pagos de arriba hasta que escribas tu propia cifra.',
    JSON.stringify([exP.dcaNode, exP.subsNode]));
  check('slice p29-P: in Spanish the "already above" alert note keeps the threshold, the price and the 1 % hysteresis',
    exP.above === 'ETH ya está por encima de $2,000 ($2,500.00 ahora), así que esta alerta salta la próxima vez que cruce $2,000 después de haber vuelto primero un 1 % al otro lado.', exP.above);
  check('slice p29-P: in Spanish the six trust statements are the drafts, keeping "solo", "falso", "en cualquier momento", "No hay reembolso automático", "2 de 2", "No hay reembolso", "17 a 23 minutos" and "sin garantía"',
    exP.trust.every((x, i) => x === es[P29P_CONSTANT_SOURCES.filter(([id]) => id.startsWith('bridge.trust.'))[i][0]]) &&
      exP.trust[0].includes('solo la verifican') && exP.trust[0].includes('mensaje falso') && exP.trust[1].includes('en cualquier momento') &&
      exP.trust[2].startsWith('No hay reembolso automático.') && exP.trust[3].includes('(2 de 2, leído en la cadena)') &&
      exP.trust[5].startsWith('No hay reembolso:') && exP.trust[5].includes('unos 17 a 23 minutos') && exP.trust[5].includes('sin garantía'),
    JSON.stringify(exP.trust));

  // What leaves the screen or feeds other English stays English with Spanish active.
  const leavingP = () => [
    P29P_PF.listText(['A', 'B']), M_PRICES.staleNoteFor({ ...quoteP, stale: true }, NOWP), M_PRICES.describeAge(7_200_000), wcm.testNetworkLabelsOr(),
    subsMod.SUBSCRIPTION_PERIOD_PRESETS.map((p) => p.label).join(', '), STK.LIDO_RISK_STATEMENT.sentences.join(' '), STK.LIDO_RISK_STATEMENT.source,
    STK.ROCKET_POOL_RISK_STATEMENT.sentences.join(' '), STK.ROCKET_POOL_RISK_STATEMENT.source, STK.LIDO_RISK_STATEMENT.intro, P29P_BS.BROWSER_SITES.map((x) => x.reason).join(' '),
  ];
  const leavingEnP = leavingP();
  const leavingEsP = (() => { I.setActiveLanguage('es'); try { return leavingP(); } finally { I.setActiveLanguage('en'); } })();
  check('slice p29-P: listText, staleNoteFor, describeAge, testNetworkLabelsOr, the preset list, the quoted Lido and Rocket Pool sentences and sources, and the stored intros and site reasons stay English with Spanish active',
    leavingEsP.join('\n') === leavingEnP.join('\n') && leavingEnP[0] === 'A and B' && leavingEnP[1] === 'price from 1 min ago' && leavingEnP[2] === '2 h ago',
    leavingEnP.slice(0, 4).join(' | '));
  const shownNets = () => [cnets.testNetworkLabelsShown(), wcm.testNetworkLabelsOr()];
  const [netsEn, orEn] = shownNets();
  const [netsEs, orEs] = (() => { I.setActiveLanguage('es'); try { return shownNets(); } finally { I.setActiveLanguage('en'); } })();
  check('slice p29-P: the Settings WalletConnect list of test networks equals testNetworkLabelsOr in English, joins with "o" in Spanish, and testNetworkLabelsOr (dApp-facing) stays English',
    netsEn === orEn && orEs === orEn && netsEs !== netsEn && netsEs.endsWith(' o OP Sepolia') && orEn.endsWith(' or OP Sepolia'), `${netsEn} | ${netsEs}`);
  const pfSrc = read('src/wallet/portfolio.ts');
  const pricesSrc = read('src/wallet/prices.ts');
  const wcSrc = read('src/wallet/walletconnect.ts');
  const plainP = (src, name) => fnBodyOf(src, name) !== '' && !/\b(?:t|tx|localize)\(/.test(fnBodyOf(src, name));
  const staysPlain = (s) => plainP(s.pf, 'listText') && plainP(s.prices, 'staleNoteFor') && plainP(s.prices, 'describeAge') && plainP(s.wc, 'testNetworkLabelsOr');
  check('slice p29-P: listText, staleNoteFor, describeAge and testNetworkLabelsOr build no text through the accessor (the gains report, the stored fired-alert text and the dApp-facing list use them)',
    staysPlain({ pf: pfSrc, prices: pricesSrc, wc: wcSrc }));

  // The screens that render the moved texts.
  const screensP = {
    pf: read('src/screens/PortfolioScreen.tsx'), nft: read('src/components/NftImage.tsx'), pa: read('src/screens/PriceAlertsScreen.tsx'), sv: read('src/screens/StakingViews.tsx'),
    stk: read('src/screens/StakingScreen.tsx'), bv: read('src/screens/BridgeViews.tsx'), br: read('src/screens/BrowserScreen.tsx'), set: readScreen(appSource, 'Settings', 'ScrollView'),
    sw: read('src/components/AccountSwitcher.tsx'), dv: read('src/screens/DcaViews.tsx'), ses: read('src/screens/SessionsScreen.tsx'),
  };
  const screensOkP = (s) =>
    s.pf.includes("t('portfolio.spoken.netWorthAmount', { amount: spokenMoney(summary.netWorth, { hidden: hideAmounts }) })") &&
    s.pf.includes("t('portfolio.spoken.notCompleteTail')") && s.pf.includes("t('portfolio.spoken.netWorthLoading')") &&
    s.pf.includes("t('portfolio.spoken.watchedTotalAmount', { amount: spokenMoney(summary.watchedTotal, { hidden: hideAmounts }) })") &&
    s.pf.includes("{t('portfolio.note.readsBounded')}") && s.pf.includes("t('portfolio.group.notValuedCount', { count: group.unvalued })") &&
    s.pf.includes("t('portfolio.account.hiddenName', { name: a.name })") && s.pf.includes("t('handle.renew.ownerSmart', { name: h.task.holder.accountName })") &&
    s.nft.includes('const label = localize(') &&
    s.pa.includes("t('priceAlerts.field.alertPriceFor', { symbol: asset.symbol })") && s.pa.includes("placeholder={tx('For example 3000')}") &&
    s.sv.includes('{localize(statement.intro)}') && s.sv.includes('“{s}”') && !/localize\(s\)|localize\(statement\.source\)/.test(s.sv) &&
    s.sv.includes("tx('amount hidden')") && s.sv.includes("tx('Rebasing: the balance changes when Lido’s oracle reports.')") &&
    s.sv.includes("t('staking.balance.worthAtLidoRate'") && s.sv.includes("t('staking.balance.worthAtRocketRate'") &&
    s.stk.includes('title={choice === c ? `✓ ${CHOICE_LABEL[c]}` : CHOICE_LABEL[c]}') &&
    (s.bv.match(/\{localize\((?:row\.)?trust\.(?:verification|control|refundRule)\)\}/g) ?? []).length === 6 && !/\{(?:row\.)?trust\.(?:verification|control|refundRule)\}/.test(s.bv) &&
    s.br.includes('{localize(s.description)}') && s.br.includes('reason: localize(s.reason)') &&
    s.set.includes('testNetworks: testNetworkLabelsShown()') && !s.set.includes('testNetworkLabelsOr') &&
    s.sw.includes("t('switcher.spoken.watchOnlyRow', { name: item.name, address: item.evmAddress ? spokenShortAddress(item.evmAddress) : tx('unknown address') })") &&
    s.dv.includes("t('dca.customPeriod.oneSwapEvery', { period: periodText(custom.seconds) })") && s.dv.includes("t('sessions.customPeriod.fromMinToMax'") &&
    s.ses.includes("t('subscriptions.customPeriod.onePaymentEvery', { period: periodText(customPeriod.seconds) })") && s.ses.includes("t('sessions.customPeriod.fromMinToMax'") &&
    [s.dv, s.ses].every((x) => !/\bdescribePeriod\(/.test(x) && !/import \{[^}]*\bdescribePeriod\b[^}]*\} from/.test(x));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: slice p29-P: the screens render the moved texts through the accessor (the Portfolio totals, rows, groups and reads note, the NFT placeholder, the alert field, the Staking intro, notes and buttons, the six Bridge trust lines, the Apps site texts, the Settings network list, the switcher\'s watch-only label, the custom-period sentences)',
    screensOkP(screensP));
  // periodText is the engine's describePeriod in English, so the custom-period sentences are the ones built before.
  const { describePeriod: enginePeriod } = await import('@shiba-wallet/chains-evm');
  check('slice p29-P: periodText gives exactly the engine\'s describePeriod in English for the periods the forms describe',
    [60, 120, 3600, 86_400, 7 * 86_400, 30 * 86_400, 365 * 86_400, 90 * 60].every((n) => PTX.periodText(n) === enginePeriod(n)));

  // Mutants.
  caughtP29P('a p29-P English entry changed by one character (a trust statement)',
    !constantsOk({ ...en, 'bridge.trust.cctpRefundRule': en['bridge.trust.cctpRefundRule'].replace('There is no refund', 'There is no refunds') }));
  const esMissingP = { ...es };
  delete esMissingP['bridge.trust.layerzeroRefundRule'];
  caughtP29P('a p29-P Spanish draft missing (a trust statement)', !P29P.every((id) => draftOk(en, esMissingP, id)));
  const driftedGolden = GOLDEN_P.cases.find((c) => c.fn === 'portfolioCountedNote');
  caughtP29P('a module whose English differs from i18n-p29p-golden.json (a golden case one character off)', (await goldenProblems([{ ...driftedGolden, out: `${driftedGolden.out}x` }], P29P_MODULES)).length === 1);
  caughtP29P('a p29-P Spanish template that dropped its placeholder (the threshold of the "already above" note)',
    !P29P.every((id) => draftOk(en, { ...es, 'priceAlerts.created.alreadyAbove': es['priceAlerts.created.alreadyAbove'].replace('cruce {threshold}', 'cruce el umbral') }, id)));
  caughtP29P('a loose entry after the p29-P block', !blockP(enSrcP.replace('  // ---- END slice p29-P ----\n', "  // ---- END slice p29-P ----\n  'x.loose': 'Loose',\n")));
  caughtP29P('a Spanish case that lost a number (the reservation of the set-up note)', (() => {
    const c = GOLDEN_P.cases.find((x) => x.fn === 'dcaSetupCostNote' && x.out.includes('8,000,000'));
    return !keptP(c.out).every((k) => exP.setup.replace('8,000,000', 'ocho millones').includes(k));
  })());
  caughtP29P('staleNoteFor built through the accessor (the gains report would put Spanish into its CSV)',
    !staysPlain({ pf: pfSrc, prices: pricesSrc.replace("return age === undefined ? 'price may be outdated'", "return age === undefined ? tx('price may be outdated')"), wc: wcSrc }));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  caughtP29P('wiring: a Bridge trust line rendered bare again (it would stay English in Spanish)',
    !screensOkP({ ...screensP, bv: screensP.bv.replace('{localize(row.trust.control)}', '{row.trust.control}') }));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  caughtP29P('wiring: a quoted Lido sentence put through the accessor (the protocol\'s own words must stay verbatim)',
    !screensOkP({ ...screensP, sv: screensP.sv.replace('“{s}”', '“{localize(s)}”') }));
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  caughtP29P('wiring: the Settings list switched back to the dApp-facing testNetworkLabelsOr',
    !screensOkP({ ...screensP, set: screensP.set.replace('testNetworks: testNetworkLabelsShown()', 'testNetworks: testNetworkLabelsOr()') }));
  caughtP29P('an engine trust statement changed while its entry stayed', !P29P_CONSTANT_SOURCES.every(([id, v]) => (id === 'bridge.trust.layerzeroControl' ? `${v} ` : v) === en[id]));
}
check(`slice p29-P: at least five mutants of its own, all caught (${P29P_CAUGHT} of ${P29P_MUTANTS})`, P29P_MUTANTS >= 5 && P29P_CAUGHT === P29P_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: slice p29-Q (phase 29, the leftovers of the Spanish device pass p29-emu3)');
// ---------------------------------------------------------------------------
// Slice p29-Q moved through the tables what the device pass p29-emu3 (the app at 421352f, Español active) still heard
// or saw in English: the Contacts header (the route had no title, so the route name showed), the name and address
// placeholders, the address caption and the scanner sentence of the Contacts form, the reading's age in the Risk
// overview's two source lines (prices.ts describeAge; the screen now uses portfolio.ts shownAge), the NFT tile's
// spoken copies and the switcher's spoken multisig row. It corrected Spanish entries that named a Settings section in
// English and made the NFTs intro name the smart account in Spanish: the entries the fixture records with "base":
// "95ee0e2". The calls recorded in scripts/fixtures/i18n-p29q-golden.json are replayed here with Spanish active and
// compared with the same calls in English now. What stays English: describeAge (the gains report and the stored
// fired-alert text use it), nftDisplayName (a shared text, also the NFT detail screen's title), the multisig account's
// name and multisigNetworkName's "network unknown", and the system camera prompt's text (app.json cameraPermission).
let P29Q_MUTANTS = 0;
let P29Q_CAUGHT = 0;
function caughtP29Q(name, wasCaught) {
  P29Q_MUTANTS += 1;
  if (wasCaught) P29Q_CAUGHT += 1;
  check(`mutant caught (slice p29-Q): ${name}`, wasCaught);
}
const P29Q_COUNT = 6;
const P29Q_KINDS = '1,0,5';
const GOLDEN_Q = JSON.parse(read('scripts/fixtures/i18n-p29q-golden.json'));
const P29Q_MODULES = { 'wallet/insights.ts': P29Q_INS, 'wallet/nfts.ts': P29Q_NFT, 'wallet/multisig.ts': MS };
// Golden cases whose answer is the same in both languages: an ERC-721 tile is spoken by its display name alone.
const sameInSpanishQ = (c) => c.fn === 'nftTileSpokenLabel' && c.args[0].standard === 'erc721';
{
  const P29Q = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '95ee0e2').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => P29Q.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (String(x).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id].trim() !== '' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  check(`slice p29-Q: ${P29Q.length} ids recorded from 95ee0e2 (${kinds[0]} literal, ${kinds[1]} templates, ${kinds[2]} composites), each with a Spanish draft that differs from the English and keeps its placeholders`,
    P29Q.length === P29Q_COUNT && kinds.join() === P29Q_KINDS && P29Q.every((id) => draftOk(en, es, id)), P29Q.filter((id) => !draftOk(en, es, id)).join(', '));
  const twoWords = (id) => /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(id.split('.').pop());
  check('slice p29-Q: the last segment of every id is at least two camelCase words', P29Q.every(twoWords), P29Q.filter((id) => !twoWords(id)).join(', '));
  const enSrcQ = read('src/i18n/en.ts');
  const esSrcQ = read('src/i18n/es.ts');
  const blockQ = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN slice p29-Q');
    const e = src.lastIndexOf('// ---- END slice p29-Q ----');
    return b > 0 && e > b && b > src.lastIndexOf('// ---- END slice p29-P ----') &&
      P29Q.every((id) => { const at = src.indexOf(`  '${id}':`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('slice p29-Q: all of them in one delimited block at the end of each table, after the p29-P block', blockQ(enSrcQ) && blockQ(esSrcQ));
  // The reused entries the moved texts are built from, with the English they had.
  const reusedOk = (table) => table['send.aa.addressLabel'] === '{label} address' && table['contacts.field.name.placeholder'] === 'For example Alice' &&
    table['settings.section.contacts'] === 'Contacts' && table['activity.amountHidden'] === 'amount hidden' && table['accounts.unknownAddress'] === 'unknown address' &&
    table['multisig.switcher.spokenRowLabel'] === `{name}, multi-signature account on {network}: ${table['accounts.switcher.multisigLine'].replace(/^Multisig — /, '')}, {address}`;
  check('slice p29-Q: the reused entries keep their English ("{label} address", "For example Alice", "Contacts", "amount hidden", "unknown address"), and the multisig row\'s entry holds the visible line accounts.switcher.multisigLine without its lead',
    reusedOk(en));

  // The recorded calls with Spanish active: every answer comes out in Spanish (it differs from the same call in English
  // now) and keeps every address, name, network and number of the recorded English; an ERC-721 tile (its display name
  // alone) is the same as in English now.
  // The golden cases, replayed in English: every recorded call gives exactly the English recorded in the file.
  const goldenBad = await goldenProblems(GOLDEN_Q.cases, P29Q_MODULES);
  const fnsQ = new Set(GOLDEN_Q.cases.map((c) => `${c.module} ${c.fn}`));
  check(`slice p29-Q: the golden cases (${GOLDEN_Q.cases.length}, first recorded from the 95ee0e2 modules): ${fnsQ.size} functions give exactly the English recorded in i18n-p29q-golden.json`,
    GOLDEN_Q.base === '95ee0e2' && GOLDEN_Q.cases.length === 31 && fnsQ.size === 4 && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  const englishNowQ = GOLDEN_Q.cases.map((c) => P29Q_MODULES[c.module][c.fn](...goldenArg(c.args)));
  const spanishCases = (() => {
    I.setActiveLanguage('es');
    try {
      return GOLDEN_Q.cases.map((c) => ({ c, out: P29Q_MODULES[c.module][c.fn](...goldenArg(c.args)) }));
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  const flatQ = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(flatQ).join(' | ') : v && typeof v === 'object' ? Object.values(v).map(flatQ).join(' | ') : String(v));
  const keptQ = (english) => (english.match(/0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}|0x[0-9a-fA-F]{40}|Multisig [0-9] \([0-9]-of-[0-9]\)|qzv7hk2wmt\.eth|Account [0-9]|(?:Ethereum|Base|Arbitrum) Sepolia|eip155:[0-9]+|[0-9]+/g) ?? []);
  const spanishBad = spanishCases.filter(({ c, out }, i) => {
    const e = flatQ(englishNowQ[i]);
    const s = flatQ(out);
    if (sameInSpanishQ(c)) return s !== e;
    return s === e || !keptQ(flatQ(c.out)).every((k) => s.includes(k));
  });
  check('slice p29-Q: with Spanish active every golden case comes out in Spanish and keeps every address, name, network and number (the two ERC-721 tiles, spoken by their name alone, stay exactly as they are)',
    spanishBad.length === 0 && spanishCases.length === GOLDEN_Q.cases.length && spanishCases.filter(({ c }) => sameInSpanishQ(c)).length === 2,
    spanishBad.slice(0, 2).map(({ c, out }) => `${c.fn}: ${goldenSer(out).slice(0, 160)}`).join('; '));
  const sourceEs = (fn, ageMs) => spanishCases.find(({ c }) => c.fn === fn && c.args[0] && c.args[0].at === 1_800_000_000_000 - ageMs)?.out.source;
  check('slice p29-Q: in Spanish the two Risk overview source lines give the age in Spanish ("leída hace 5 min", "hace 3 h", "hace 9 días", "hace menos de un minuto"), and no source line says "ago"',
    sourceEs('approvalsSection', 310_000) === 'Fuente: la búsqueda de la pantalla Aprobaciones para Account 1 en Ethereum Sepolia, leída hace 5 min.' &&
      sourceEs('concentrationSection', 10_860_000) === 'Fuente: la pantalla Portafolio, leída hace 3 h.' &&
      sourceEs('concentrationSection', 9 * 86_400_000) === 'Fuente: la pantalla Portafolio, leída hace 9 días.' &&
      sourceEs('approvalsSection', 30_000) === 'Fuente: la búsqueda de la pantalla Aprobaciones para Account 1 en Ethereum Sepolia, leída hace menos de un minuto.' &&
      spanishCases.every(({ out }) => typeof out !== 'object' || !/\bago\b/.test(out.source)),
    `${sourceEs('approvalsSection', 310_000)} | ${sourceEs('concentrationSection', 10_860_000)}`);
  check('slice p29-Q: shownAge (what the source lines now use) gives exactly prices.ts describeAge in English at every boundary',
    [60_000, 119_999, 59 * 60_000 + 59_999, 3_600_000, 47 * 3_600_000 + 3_599_999, 48 * 3_600_000, 30 * 86_400_000].every((a) => P29P_PF.shownAge(a) === M_PRICES.describeAge(a)));
  const insSrc = read('src/wallet/insights.ts');
  const ageTextBody = (src) => { const at = src.indexOf('\nfunction ageText('); return at < 0 ? '' : src.slice(at, src.indexOf('\n}\n', at) + 2); };
  const ageTextOk = (src) => ageTextBody(src).includes(': shownAge(age);') && !/\bdescribeAge\b/.test(src.replace(/\/\*[\s\S]*?\*\//g, ''));
  check('slice p29-Q: insights.ts ageText goes through shownAge and the module no longer calls describeAge', ageTextOk(insSrc));
  // The Spanish of the spoken labels, exact.
  const exQ = (() => {
    I.setActiveLanguage('es');
    try {
      return {
        ms: spanishCases.find(({ c }) => c.fn === 'multisigSwitcherA11yLabel')?.out,
        noAddr: spanishCases.filter(({ c }) => c.fn === 'multisigSwitcherA11yLabel').at(-1)?.out,
        one: spanishCases.find(({ c }) => c.fn === 'nftTileSpokenLabel')?.out,
        hidden: spanishCases.find(({ c }) => c.fn === 'nftTileSpokenLabel' && c.args[2] === true)?.out,
        rationale: [P29Q_AR.contactScanRationale('Ethereum Sepolia'), P29Q_AR.contactScanRationale('Base Sepolia')],
        caption: I.t('send.aa.addressLabel', { label: 'Ethereum Sepolia' }),
        placeholders: [I.localize('For example Alice'), I.localize('Paste or type the address')],
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-Q: in Spanish the switcher\'s multisig row keeps the name, the network and the short address, and speaks the Spanish visible line',
    exQ.ms === 'Multisig 2 (2-of-3), cuenta de firma múltiple en Ethereum Sepolia: las operaciones necesitan cofirmantes; solo redes de Ethereum, 0x944c…0d38' &&
      exQ.ms.includes(es['accounts.switcher.multisigLine'].replace(/^Firma múltiple: /, '')) && exQ.noAddr.endsWith(`, ${es['accounts.unknownAddress']}`), `${exQ.ms} | ${exQ.noAddr}`);
  check('slice p29-Q: in Spanish the NFT tile says "1 copia" and "importe oculto"', exQ.one === 'qzv7hk2wmt.eth, 1 copia' && exQ.hidden === 'qzv7hk2wmt.eth, importe oculto', `${exQ.one} | ${exQ.hidden}`);
  check('slice p29-Q: in Spanish the Contacts form reads "Dirección de Ethereum Sepolia", "Por ejemplo …" / "Pega o escribe la dirección", and one scanner sentence for both articles',
    exQ.caption === 'Dirección de Ethereum Sepolia' && exQ.placeholders[0] === es['contacts.field.name.placeholder'] && exQ.placeholders[1] === 'Pega o escribe la dirección' &&
      exQ.rationale[0] === 'Apunta la cámara al código QR de una dirección de Ethereum Sepolia. La cámara solo se usa para leer el código.' &&
      exQ.rationale[1] === 'Apunta la cámara al código QR de una dirección de Base Sepolia. La cámara solo se usa para leer el código.' &&
      I.translateFrom({ en, es }, 'es', 'contacts.scan.cameraRationaleAn', { network: 'X' }) === I.translateFrom({ en, es }, 'es', 'contacts.scan.cameraRationale', { network: 'X' }),
    JSON.stringify(exQ.rationale));
  // The scanner sentence is in-app text: the QR scanner renders it in its own modal and asks the system for the camera
  // with no text of its own (expo-camera 57's requestPermission takes no argument; the iOS prompt text is app.json's
  // cameraPermission, NSCameraUsageDescription).
  const qrSrc = read('src/components/QrScanner.tsx');
  check('slice p29-Q: the QR scanner shows its rationale as a Text in its own modal and requests the camera permission with no argument (the sentence never reaches the system prompt)',
    qrSrc.includes('<Text style={[styles.rationale, { color: theme.text }]}>{rationale}</Text>') && qrSrc.includes('onPress={() => void requestPermission()}') &&
      (qrSrc.match(/\{rationale\}/g) ?? []).length === 1 && !/requestPermission\([^)]/.test(qrSrc));
  // The NFTs intro: its smart-account label through localize, so the Spanish sentence ("Tu …, no está incluida") names a
  // feminine "cuenta inteligente" for each of the label's four forms.
  const lowerFirstQ = (x) => x.charAt(0).toLowerCase() + x.slice(1);
  const smartForms = [{ recovered: true, accountType: 'kernel-v3.3' }, { accountType: 'kernel-v3.3' }, { accountType: 'simple' }, { accountType: 'kernel-7702' }].map((x) => aa.smartAccountAddressLabel(x));
  const introEs = smartForms.map((l) => I.fill(es['nfts.smartNotIncluded'], { label: lowerFirstQ(I.localizeIn('es', l)), address: '0xABC' }));
  check('slice p29-Q: in Spanish the NFTs intro names "tu cuenta inteligente …, no está incluida" for each of the four smart-account labels, never "smart account"',
    introEs.every((x) => x.startsWith('Tu cuenta inteligente') && x.includes(', no está incluida') && !/smart account/i.test(x)), introEs[1]);

  // The Spanish corrections: no Spanish entry names a Settings section by its English name where es.ts has a Spanish one
  // (settings.language.shared names the screens in English on purpose: it says that shared texts do).
  // Each section's whole name, and its name without a closing parenthesis ("Account Abstraction"), when the Spanish
  // differs ("Apps (in-app browser)" counts whole, "Apps" alone does not: it is "Apps" in Spanish too).
  const bare = (x) => x.replace(/ \([^)]*\)$/, '');
  const sectionNames = Object.keys(en).filter((id) => id.startsWith('settings.section.'))
    .flatMap((id) => [[en[id], es[id]], [bare(en[id]), bare(es[id])]]).filter(([e, sp]) => e !== sp && e.length > 3).map(([e]) => e)
    .filter((n, i, a) => a.indexOf(n) === i);
  const englishSectionIn = (table) => Object.entries(table).filter(([id]) => id !== 'settings.language.shared')
    .flatMap(([id, v]) => sectionNames.filter((n) => new RegExp(`(?:→|\\ben|\\bde|\\bsección)\\s+${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(v)).map((n) => `${id}: ${n}`));
  check(`slice p29-Q: no Spanish entry names a Settings section in English after "→", "en", "de" or "sección" (${sectionNames.length} English section names checked)`,
    englishSectionIn(es).length === 0 && sectionNames.includes('Records backup') && sectionNames.includes('Account Abstraction'), englishSectionIn(es).join('; '));
  check('slice p29-Q: the corrected entries name the sections as es.ts does ("Copia de seguridad de los registros", "Abstracción de cuentas")',
    es['activity.note.privacy'].includes('(Ajustes → Cuentas y copia de seguridad → Copia de seguridad de los registros)') && es['settings.section.recordsBackup'] === 'Copia de seguridad de los registros' &&
      es['upgrade.needsBundler'].includes('(Ajustes → Cuenta inteligente → Abstracción de cuentas)') && es['settings.section.aa'].startsWith('Abstracción de cuentas') &&
      ['settings.dev.testNetworkHint', 'settings.dev.testNetworkHintNoSimple'].every((id) => es[id].includes('La sección Abstracción de cuentas') && !es[id].includes('Account Abstraction')) &&
      es['settings.customNote.testSmart'].includes('pega una fábrica en Abstracción de cuentas'));

  // The screens that render the moved texts.
  const screensQ = { contacts: read('src/screens/ContactsScreen.tsx'), app: read('App.tsx'), nfts: read('src/screens/NftsScreen.tsx'), sw: read('src/components/AccountSwitcher.tsx') };
  const screensOkQ = (s) =>
    s.contacts.includes("placeholder={tx('For example Alice')}") && s.contacts.includes("placeholder={tx('Paste or type the address')}") &&
    (s.contacts.match(/fieldLabel\('contact-address', t\('send\.aa\.addressLabel', \{ label: addNetwork\?\.network\.label \?\? '' \}\)\)/g) ?? []).length === 3 &&
    !s.contacts.includes("network.label ?? ''} address`") && s.contacts.includes("rationale={contactScanRationale(addNetwork?.network.label ?? '')}") &&
    !s.contacts.includes('englishIndefiniteArticle') &&
    s.app.includes("<Stack.Screen name=\"Contacts\" component={ContactsScreen} options={{ title: tx('Contacts') }} />") &&
    s.nfts.includes('lowerFirst(localize(smartAccountAddressLabel(smartInfo)))') && s.nfts.includes('accessibilityLabel={nftTileSpokenLabel(nft, evmChain.caip2, hideAmounts)}') &&
    s.sw.includes('? { accessibilityLabel: multisigSwitcherA11yLabel(item) }');
  check('slice p29-Q: the screens render the moved texts through the accessor (the Contacts title, placeholders, caption and scanner sentence, the NFTs intro label, the tile and multisig row labels)',
    screensOkQ(screensQ));

  // Mutants.
  const esMissingQ = { ...es };
  delete esMissingQ['contacts.field.pasteOrTypeAddress'];
  caughtP29Q('a p29-Q Spanish draft missing (the address placeholder)', !P29Q.every((id) => draftOk(en, esMissingQ, id)));
  const driftedGolden = GOLDEN_Q.cases.find((c) => c.fn === 'multisigSwitcherA11yLabel');
  caughtP29Q('a module whose English differs from i18n-p29q-golden.json (a golden case one character off)', (await goldenProblems([{ ...driftedGolden, out: `${driftedGolden.out}x` }], P29Q_MODULES)).length === 1);
  caughtP29Q('a p29-Q Spanish template that dropped its placeholder (the multisig row\'s address)',
    !P29Q.every((id) => draftOk(en, { ...es, 'multisig.switcher.spokenRowLabel': es['multisig.switcher.spokenRowLabel'].replace(', {address}', '') }, id)));
  caughtP29Q('a loose entry after the p29-Q block', !blockQ(enSrcQ.replace('  // ---- END slice p29-Q ----\n', "  // ---- END slice p29-Q ----\n  'x.loose': 'Loose',\n")));
  const multisigRowCase = GOLDEN_Q.cases.find((c) => c.fn === 'multisigSwitcherA11yLabel');
  caughtP29Q('a Spanish case that lost the short address (the multisig row)', !keptQ(multisigRowCase.out).every((k) => exQ.ms.replace('0x944c…0d38', 'su dirección').includes(k)));
  caughtP29Q('the multisig row\'s entry no longer holding the visible line (a co-signer word changed)',
    !reusedOk({ ...en, 'multisig.switcher.spokenRowLabel': en['multisig.switcher.spokenRowLabel'].replace('co-signers', 'cosigners') }));
  caughtP29Q('insights.ts ageText back on describeAge (the "5 min ago" the pass heard)',
    !ageTextOk(insSrc.replace(": shownAge(age);", ': describeAge(age);').replace("import { formatMoney,", "import { describeAge } from './prices.ts';\nimport { formatMoney,")));
  caughtP29Q('a Spanish entry naming "Records backup" again', englishSectionIn({ ...es, 'activity.note.privacy': es['activity.note.privacy'].replace('Copia de seguridad de los registros', 'Records backup') }).length === 1);
  caughtP29Q('the Contacts name placeholder a bare literal again', !screensOkQ({ ...screensQ, contacts: screensQ.contacts.replace("placeholder={tx('For example Alice')}", 'placeholder="For example Alice"') }));
  caughtP29Q('the NFTs intro without localize (the "Tu smart account" the pass saw)',
    !screensOkQ({ ...screensQ, nfts: screensQ.nfts.replace('lowerFirst(localize(smartAccountAddressLabel(smartInfo)))', 'lowerFirst(smartAccountAddressLabel(smartInfo))') }));
}
check(`slice p29-Q: at least five mutants of its own, all caught (${P29Q_CAUGHT} of ${P29Q_MUTANTS})`, P29Q_MUTANTS >= 5 && P29Q_CAUGHT === P29Q_MUTANTS);

// Table mutants: the same checks, run on broken copies of the tables.
{
  const esBroken = { ...es, 'home.token.send': 'Enviar' };
  caught('a Spanish entry that dropped its placeholder', placeholders(en['home.token.send']).join() !== placeholders(esBroken['home.token.send']).join());
  const esMissing = { ...es };
  delete esMissing['inbox.empty'];
  caught('a Spanish table missing an id', EN_IDS.some((id) => typeof esMissing[id] !== 'string'));
  const enExtra = { ...en, 'home.unusedThing': 'A sentence no screen shows.' };
  caught('an unused id added to the table', unusedIds(enExtra, SCANS).includes('home.unusedThing'));
}
check(`at least six mutants, all caught (${mutantsCaught} of ${mutants + 3} including the table mutants)`, mutants + 3 >= 6 && mutantsCaught === mutants + 3);
check(`phase 23 item 8: at least three mutants of its own, all caught (${ITEM8_CAUGHT} of ${ITEM8_MUTANTS})`, ITEM8_MUTANTS >= 3 && ITEM8_CAUGHT === ITEM8_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: the update command re-records the golden files (each case in the file\'s own form)');
// ---------------------------------------------------------------------------
let GOLDEN_UPDATE_MUTANTS = 0;
let GOLDEN_UPDATE_CAUGHT = 0;
{
  const caughtG = (name, wasCaught) => {
    GOLDEN_UPDATE_MUTANTS += 1;
    if (wasCaught) GOLDEN_UPDATE_CAUGHT += 1;
    check(`mutant caught (golden update): ${name}`, wasCaught);
  };
  const texts = Object.fromEntries(GOLDEN_FILES.map((f) => [f, read(f)]));
  const plans = Object.fromEntries(await Promise.all(GOLDEN_FILES.map(async (f) => [f, await goldenUpdatePlan(f, texts[f])])));
  const caseCount = GOLDEN_FILES.reduce((n, f) => n + JSON.parse(texts[f]).cases.length, 0);
  const problems = GOLDEN_FILES.flatMap((f) => [...plans[f].errors, ...plans[f].unwritable.map((k) => `${f} case ${k}: its "out" cannot be written back in the file's own form`)]);
  check(`the update command replays every case of the ${GOLDEN_FILES.length} golden files without error and can write each one back in its file's own form (${caseCount} cases)`,
    GOLDEN_FILES.length === 8 && caseCount === 1196 && problems.length === 0, problems.slice(0, 3).join('; '));
  // The mutants below start from each file as the update would leave it (the file itself when the table and the
  // file agree), so that a real difference between them fails only the replays above, never a mutant.
  const synced = Object.fromEntries(GOLDEN_FILES.map((f) => [f, plans[f].newText]));
  const again = Object.fromEntries(await Promise.all(GOLDEN_FILES.map(async (f) => [f, await goldenUpdatePlan(f, synced[f])])));
  check('…an update with nothing to change writes no byte (each file as the update leaves it, updated again, gives no change and the same text)',
    GOLDEN_FILES.every((f) => again[f].changes.length === 0 && again[f].errors.length === 0 && again[f].newText === synced[f]));
  // The update imports each case's module by its path; the checks above use their own tables of the same modules.
  const tables = {
    'scripts/fixtures/i18n-fourth-pass-golden.json': FOURTH_MODULES, 'scripts/fixtures/i18n-fifth-pass-golden.json': FIFTH_MODULES,
    'scripts/fixtures/i18n-sixth-pass-golden.json': SIXTH_MODULES, 'scripts/fixtures/i18n-seventh-pass-golden.json': SEVENTH_MODULES,
    'scripts/fixtures/i18n-p29m-golden.json': P29M_MODULES, 'scripts/fixtures/i18n-p29n-golden.json': P29N_MODULES,
    'scripts/fixtures/i18n-p29p-golden.json': P29P_MODULES, 'scripts/fixtures/i18n-p29q-golden.json': P29Q_MODULES,
  };
  const sameModules = [];
  for (const f of GOLDEN_FILES) {
    const byPath = await goldenModulesFor(JSON.parse(texts[f]).cases);
    if (!Object.keys(byPath).every((m) => tables[f][m] === byPath[m])) sameModules.push(f);
  }
  check('…and it replays each golden file against the same module instances the checks above use', sameModules.length === 0, sameModules.join(', '));

  // A case one character off: the replay finds it, and the update writes back exactly the file as it was.
  const offByOne = (f, k) => {
    const text = synced[f];
    const span = jsonWithSpans(text).entries.find(([key]) => key === 'cases')[1].items[k].entries.find(([key]) => key === 'out')[1];
    const c = JSON.parse(text).cases[k];
    return text.slice(0, span.start) + JSON.stringify(`${c.out}x`) + text.slice(span.end);
  };
  for (const f of ['scripts/fixtures/i18n-fourth-pass-golden.json', 'scripts/fixtures/i18n-seventh-pass-golden.json']) {
    const k = JSON.parse(synced[f]).cases.findIndex((c) => typeof c.out === 'string');
    const broken = offByOne(f, k);
    const plan = await goldenUpdatePlan(f, broken, tables[f]);
    caughtG(`a case one character off in ${f.replace('scripts/fixtures/', '')} is found by the replay and the update restores the file byte for byte`,
      (await goldenProblems(JSON.parse(broken).cases, tables[f])).length === 1 && plan.errors.length === 0 && plan.changes.length === 1 && plan.newText === synced[f]);
  }
  // A sentence a golden function builds, reworded in the table (in memory only): the replay catches the cases that
  // show it, and the update re-records exactly those, leaving the rest of the file as it was.
  const f7 = 'scripts/fixtures/i18n-seventh-pass-golden.json';
  const id7 = 'accounts.switcher.label';
  const before7 = en[id7];
  let reworded = { bad: 0, plan: null };
  try {
    en[id7] = `${before7} (reworded)`;
    reworded = { bad: (await goldenProblems(JSON.parse(synced[f7]).cases, SEVENTH_MODULES)).length, plan: await goldenUpdatePlan(f7, synced[f7], SEVENTH_MODULES) };
  } finally {
    en[id7] = before7;
  }
  const rp = reworded.plan;
  caughtG('a sentence built by a golden function reworded in the table: the replay fails and the update re-records exactly the cases that show it',
    reworded.bad > 0 && rp.errors.length === 0 && rp.changes.length === reworded.bad &&
      rp.changes.every((ch) => ch.fn === 'accountSwitcherLabel' && goldenSer(ch.next).includes(' (reworded)') && !goldenSer(ch.old).includes(' (reworded)')) &&
      rp.newText !== synced[f7] && rp.newText.replaceAll(' (reworded)', '') === synced[f7] && en[id7] === before7);
  const gone = texts[f7].replace('"fn": "accountSwitcherLabel"', '"fn": "noSuchFunction"');
  const gonePlan = await goldenUpdatePlan(f7, gone, SEVENTH_MODULES);
  caughtG('a case whose function is gone is an error, and the file is not to be written', gone !== texts[f7] && gonePlan.errors.some((e) => e.includes('noSuchFunction')));
  const throwing = { ...SEVENTH_MODULES, 'wallet/accounts.ts': { ...ACC, accountSwitcherLabel: () => { throw new Error('boom'); } } };
  caughtG('a case whose function throws is an error, and the file is not to be written',
    (await goldenUpdatePlan(f7, texts[f7], throwing)).errors.some((e) => e.includes('throws: boom')));
  const f4 = 'scripts/fixtures/i18n-fourth-pass-golden.json';
  const escaped = texts[f4].replace('’', '\\u2019');
  caughtG('a case whose "out" is written in a form the update cannot reproduce (an escaped apostrophe) is found',
    escaped !== texts[f4] && (await goldenUpdatePlan(f4, escaped, FOURTH_MODULES)).unwritable.length === plans[f4].unwritable.length + 1);
  check(`golden update: at least five mutants of its own, all caught (${GOLDEN_UPDATE_CAUGHT} of ${GOLDEN_UPDATE_MUTANTS})`,
    GOLDEN_UPDATE_MUTANTS >= 5 && GOLDEN_UPDATE_CAUGHT === GOLDEN_UPDATE_MUTANTS);
}

console.log(`\ncheck-i18n: ${passed} passed, ${failed} failed (${mutants + 3 + SNAPSHOT_MUTANTS + GOLDEN_UPDATE_MUTANTS + ITEM8_MUTANTS + THIRD_MUTANTS + FOURTH_MUTANTS + FIFTH_MUTANTS + PERIOD_MUTANTS + SIXTH_MUTANTS + P29K_MUTANTS + P29L_MUTANTS + P29M_MUTANTS + P29N_MUTANTS + P29P_MUTANTS + P29Q_MUTANTS} mutants)`);
if (failed > 0) process.exit(1);
