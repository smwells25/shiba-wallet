// Entirely OFFLINE: the one reader and writer of the versioned envelope in
// which the wallet's stores keep their records (src/wallet/stored-envelope.ts),
// and the stores that use it, held to a record of what each store read, wrote
// and answered before it used the helper.
//
//   1. The record (fixtures/store-envelope-before.json): every store listed in
//      store-envelope-trace.mjs, driven through its own functions against a
//      recording stand-in for AsyncStorage, from the tree before the stores
//      moved onto the helper. The current tree must give the same trace byte
//      for byte: the text written for each state, and for each stored text
//      (nothing, not JSON, another version, the other spelling of the version
//      field, a body of the wrong shape, a record the store wrote itself, a
//      failing read, …) what each read answers and what each save leaves in
//      the storage, with every storage call in order.
//   2. The helper's own rules, each by behaviour, and mutants of the helper,
//      each caught by a line that names its rule.
//   3. Mutants of the stores' own use of the helper (the wrong spelling, the
//      wrong key, an outcome handled as another), each caught by the record.
//   4. What the helper loads and reaches: nothing (no package, no other file
//      of the app), so nothing of React, the key vault, the storage or the
//      network; with mutants.
//
// A mutant that cannot be built is a FAIL line, never a pass.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-store-envelope.mjs
//
// The record was taken from the tree before the stores moved, with
//
//   node scripts/check-store-envelope.mjs --record [--stores <name>,<name>]
//
// which refuses to record a store whose module already imports the helper.
// It is not brought up to date from a later tree: a change of what a store
// reads, writes or answers is a change of the record, made and reviewed on
// its own.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, failed, mutantLoader, passed, writeModuleCopies } from './harness.mjs';
import { appSource, blindSpotList, reachCheckRows } from './source-query.mjs';
import { STORES, traceStore } from './store-envelope-trace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
const FIXTURE_FILE = join(HERE, 'fixtures', 'store-envelope-before.json');
const HELPER_FILE = 'src/wallet/stored-envelope.ts';
const json = (v) => JSON.stringify(v);
const readApp = (rel) => readFileSync(join(APP, rel), 'utf8');
const usesHelper = (rel) => /from '\.\/stored-envelope\.ts'/.test(readApp(rel));

/**
 * The record as text: one field per line, with no space after a field's
 * colon. The pre-commit secret scan compares every line of the local secrets
 * folder's files with the committed text, and a pretty-printed line such as a
 * version field followed by a comma can equal one of them. A byte-order mark
 * (in the scenario that stores one) is written as the escape \ufeff, so that
 * the file holds no invisible character.
 */
function fixtureText(value) {
  return JSON.stringify(value, null, 1).replace(/^(\s*"(?:[^"\\]|\\.)*"): /gm, '$1:').replace(/\ufeff/g, '\\ufeff') + '\n';
}

const loadReal = (def) => import(pathToFileURL(join(APP, def.rel)).href);

if (process.argv.includes('--record')) {
  const only = process.argv.includes('--stores') ? process.argv[process.argv.indexOf('--stores') + 1].split(',') : null;
  let record = {};
  try {
    record = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8'));
  } catch {
    record = {};
  }
  for (const def of STORES) {
    if (only && !only.includes(def.name)) continue;
    if (usesHelper(def.rel)) {
      console.error(`refused: ${def.rel} already imports the helper; the record is taken only from the tree before the store moved`);
      process.exit(1);
    }
    record[def.name] = await traceStore(def, await loadReal(def));
    console.log(`recorded ${def.name}`);
  }
  const ordered = Object.fromEntries(STORES.filter((d) => d.name in record).map((d) => [d.name, record[d.name]]));
  writeFileSync(FIXTURE_FILE, fixtureText(ordered));
  console.log(`wrote ${Object.keys(ordered).length} stores to ${FIXTURE_FILE}`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// 1. The record
// ---------------------------------------------------------------------------

const RECORD = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8'));

/** '' when `got` is the recorded trace `want`, else where the first difference is. */
function firstDifference(want, got) {
  for (const key of Object.keys(want.writes)) {
    const w = want.writes[key];
    const g = got.writes[key] ?? [];
    if (w.length !== g.length) return `${key}: ${w.length} write steps recorded, ${g.length} now`;
    for (let i = 0; i < w.length; i += 1) {
      if (json(w[i]) !== json(g[i])) return `${key}, write step "${w[i].step}": recorded ${json(w[i])}, now ${json(g[i])}`;
    }
  }
  for (const key of Object.keys(want.scenarios)) {
    for (const [name, w] of Object.entries(want.scenarios[key])) {
      const g = got.scenarios[key]?.[name];
      if (json(w) !== json(g)) return `${key}, scenario ${name}: recorded ${json(w)}, now ${json(g) ?? '(none)'}`;
    }
    const extra = Object.keys(got.scenarios[key] ?? {}).filter((n) => !(n in want.scenarios[key]));
    if (extra.length > 0) return `${key}: scenarios not in the record: ${extra.join(', ')}`;
  }
  const extraKeys = Object.keys(got.scenarios).filter((k) => !(k in want.scenarios));
  return extraKeys.length > 0 ? `keys not in the record: ${extraKeys.join(', ')}` : '';
}

/** The per-scenario comparison rows of one store's trace against the record. */
function recordRows(def, got) {
  const want = RECORD[def.name];
  const rows = [];
  for (const key of Object.keys(want.writes)) {
    rows.push([`${def.name}: ${key}: the text written for each state, and by the reset, is the recorded text`,
      json(want.writes[key]) === json(got.writes[key]),
      firstDifference({ writes: { [key]: want.writes[key] }, scenarios: {} }, { writes: { [key]: got.writes[key] ?? [] }, scenarios: {} })]);
  }
  for (const key of Object.keys(want.scenarios)) {
    for (const name of Object.keys(want.scenarios[key])) {
      const w = want.scenarios[key][name];
      const g = got.scenarios[key]?.[name];
      rows.push([`${def.name}: ${key}: ${name}: every read and every save after it as recorded`, json(w) === json(g),
        `recorded ${json(w).slice(0, 600)}, now ${String(json(g)).slice(0, 600)}`]);
    }
  }
  return rows;
}

console.log('check-store-envelope: 1. every store as recorded before it moved onto the helper');
check('the record and the list of traced stores name the same stores, in the same order',
  json(Object.keys(RECORD)) === json(STORES.map((d) => d.name)), `record ${json(Object.keys(RECORD))}`);
for (const def of STORES) {
  if (!(def.name in RECORD)) continue;
  const got = await traceStore(def, await loadReal(def), RECORD[def.name]);
  for (const [name, ok, detail] of recordRows(def, got)) check(name, ok, detail);
}
for (const def of STORES) {
  const text = readApp(def.rel);
  check(`${def.name}: ${def.rel} reads and writes its envelope through the helper, and spells no envelope of its own`,
    usesHelper(def.rel) && !/STORE_VERSION|JSON\.stringify\(\{\s*(version|v):/.test(text),
    usesHelper(def.rel) ? 'an envelope is still written by hand' : 'the helper is not imported');
}

// ---------------------------------------------------------------------------
// 2. The helper's rules, and mutants of the helper
// ---------------------------------------------------------------------------

/** A format for the rules below; `seen` collects every argument the cleaning received. */
function format(versionField, version, clean = (e) => e) {
  const seen = [];
  return { versionField, version, seen, clean: (e) => { seen.push(e); return clean(e); } };
}
const unreadable = (reason) => json({ state: 'unreadable', reason });
const ABSENT = json({ state: 'absent' });

/** Runs `fn`; the thrown error, or null. */
function thrown(fn) {
  try {
    fn();
    return null;
  } catch (e) {
    return e;
  }
}

/**
 * The helper's rules, each as [rule, ok, detail], over the module `h`. Every
 * rule passes for the real helper; each mutant below breaks the rule it names.
 */
async function helperRules(h) {
  const rules = [];
  const rule = (name, ok, detail = '') => rules.push([name, ok, detail]);
  const safe = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      rule(name, false, `threw: ${e && e.message}`);
    }
  };

  await safe('nothing stored answers absent', () => {
    const f = format('version', 1);
    rule('nothing stored answers absent', json(h.parseEnvelope(null, f)) === ABSENT && f.seen.length === 0, json(h.parseEnvelope(null, f)));
  });
  await safe('text that is not JSON answers unreadable, not-json', () => {
    const got = ['', '{', 'undefined', "{'version':1}", '{"version":1,}'].map((t) => json(h.parseEnvelope(t, format('version', 1))));
    rule('text that is not JSON answers unreadable, not-json', got.every((g) => g === unreadable('not-json')), got.join(' '));
  });
  await safe('the stored text is parsed exactly as stored: nothing trimmed or repaired', async () => {
    const bom = '\ufeff{"version":1,"a":1}';
    const refused = [
      json(h.parseEnvelope(bom, format('version', 1))),
      json(await h.readEnvelope(async () => bom, format('version', 1))),
      json(h.parseEnvelope('\ufeff{"v":1}', format('v', 1))),
      json(h.parseEnvelope('{"version":1}\u0000', format('version', 1))),
      json(h.parseEnvelope('\u00a0{"version":1}', format('version', 1))),
    ];
    // What JSON.parse itself accepts is read, and the values reach the
    // cleaning as stored (a mark or spaces inside a value stay).
    const f = format('version', 1);
    const kept = json(h.parseEnvelope(' \n{"version":1,"a":"\ufeff x "}\t', f));
    rule('the stored text is parsed exactly as stored: nothing trimmed or repaired',
      refused.every((g) => g === unreadable('not-json')) && kept === json({ state: 'read', body: { version: 1, a: '\ufeff x ' } }) &&
        f.seen.length === 1 && f.seen[0].a === '\ufeff x ',
      `${refused.join(' ')} ${kept}`);
  });
  await safe('JSON that is not a plain object answers unreadable, not-an-object', () => {
    const got = ['null', '[]', '[1]', '[{"version":1}]', '"x"', '1', 'true'].map((t) => json(h.parseEnvelope(t, format('version', 1))));
    rule('JSON that is not a plain object answers unreadable, not-an-object', got.every((g) => g === unreadable('not-an-object')), got.join(' '));
  });
  await safe('the version is read under the format\'s spelling only', () => {
    const cases = [
      [format('version', 1), '{"v":1,"a":1}', unreadable('version')],
      [format('v', 1), '{"version":1,"a":1}', unreadable('version')],
      [format('v', 1), '{"version":2,"v":1}', json({ state: 'read', body: { version: 2, v: 1 } })],
      [format('version', 1), '{"v":2,"version":1}', json({ state: 'read', body: { v: 2, version: 1 } })],
      [format('v', 1), '{"v":1}', json({ state: 'read', body: { v: 1 } })],
    ];
    const got = cases.map(([f, t]) => json(h.parseEnvelope(t, f)));
    rule('the version is read under the format\'s spelling only', cases.every(([, , want], i) => got[i] === want), got.join(' '));
  });
  await safe('only exactly the format\'s version is accepted', () => {
    const refused = ['{"version":0}', '{"version":2}', '{"version":"1"}', '{"version":null}', '{}', '{"version":1.5}', '{"version":true}', '{"version":[1]}']
      .map((t) => json(h.parseEnvelope(t, format('version', 1))));
    const two = format('version', 2);
    const v2 = [json(h.parseEnvelope('{"version":2}', two)), json(h.parseEnvelope('{"version":1}', two)), json(h.parseEnvelope('{"version":3}', two))];
    rule('only exactly the format\'s version is accepted',
      refused.every((g) => g === unreadable('version')) && v2[0] === json({ state: 'read', body: { version: 2 } }) &&
        v2[1] === unreadable('version') && v2[2] === unreadable('version'),
      `${refused.join(' ')} | version 2: ${v2.join(' ')}`);
  });
  await safe('the cleaning receives the whole object and its answer is the body; null answers unreadable, shape', () => {
    const body = { made: 'by the cleaning' };
    const f = format('version', 1, () => body);
    const read = h.parseEnvelope('{"version":1,"a":[1,2],"b":{"c":null}}', f);
    const refusing = format('version', 1, () => null);
    const refused = h.parseEnvelope('{"version":1,"a":1}', refusing);
    rule('the cleaning receives the whole object and its answer is the body; null answers unreadable, shape',
      read.state === 'read' && read.body === body && f.seen.length === 1 && json(f.seen[0]) === '{"version":1,"a":[1,2],"b":{"c":null}}' &&
        json(refused) === unreadable('shape') && refusing.seen.length === 1,
      `${json(read)} ${json(f.seen)} ${json(refused)}`);
  });
  await safe('the cleaning is not called when an earlier check fails', () => {
    const f = format('version', 1);
    for (const t of [null, '', '{', 'null', '[]', '"x"', '{"version":2}', '{"v":1}']) h.parseEnvelope(t, f);
    rule('the cleaning is not called when an earlier check fails', f.seen.length === 0, json(f.seen));
  });
  await safe('a throw of the cleaning is not caught, by either reader', async () => {
    const boom = new Error('the cleaning threw');
    const f = format('version', 1, () => {
      throw boom;
    });
    const sync = thrown(() => h.parseEnvelope('{"version":1}', f));
    let async = null;
    try {
      await h.readEnvelope(async () => '{"version":1}', f);
    } catch (e) {
      async = e;
    }
    rule('a throw of the cleaning is not caught, by either reader', sync === boom && async === boom, `${sync && sync.message} / ${async && async.message}`);
  });
  await safe('readEnvelope: a failed read answers unreadable, storage; a read text is parsed as parseEnvelope parses it', async () => {
    let calls = 0;
    const rejects = await h.readEnvelope(() => {
      calls += 1;
      return Promise.reject(new Error('the disk said no'));
    }, format('version', 1));
    const throwsNow = await h.readEnvelope(() => {
      throw new Error('thrown before any promise');
    }, format('version', 1));
    const texts = [null, '', '[]', '{"version":2}', '{"version":1,"x":1}'];
    const same = [];
    for (const t of texts) same.push(json(await h.readEnvelope(async () => t, format('version', 1))) === json(h.parseEnvelope(t, format('version', 1))));
    rule('readEnvelope: a failed read answers unreadable, storage; a read text is parsed as parseEnvelope parses it',
      json(rejects) === unreadable('storage') && json(throwsNow) === unreadable('storage') && calls === 1 && same.every(Boolean),
      `${json(rejects)} ${json(throwsNow)} calls ${calls} same ${json(same)}`);
  });
  await safe('encodeEnvelope: the version first under the header\'s spelling, then the fields in their order', () => {
    const fields = { b: 1, a: [2, { z: 1, y: 2 }], c: undefined, d: null };
    const cases = [
      [h.encodeEnvelope({ versionField: 'version', version: 1 }, fields), '{"version":1,"b":1,"a":[2,{"z":1,"y":2}],"d":null}'],
      [h.encodeEnvelope({ versionField: 'v', version: 1 }, fields), '{"v":1,"b":1,"a":[2,{"z":1,"y":2}],"d":null}'],
      [h.encodeEnvelope({ versionField: 'version', version: 3 }, { records: {} }), '{"version":3,"records":{}}'],
      [h.encodeEnvelope({ versionField: 'version', version: 1 }, { networks: { x: 1 } }), JSON.stringify({ version: 1, networks: { x: 1 } })],
      [h.encodeEnvelope({ versionField: 'version', version: 1 }, {}), '{"version":1}'],
    ];
    rule('encodeEnvelope: the version first under the header\'s spelling, then the fields in their order', cases.every(([got, want]) => got === want),
      cases.map(([got]) => got).join(' '));
  });
  await safe('encodeEnvelope refuses a field named like the version field or like an array index, and takes any other', () => {
    const header = { versionField: 'version', version: 1 };
    const refusedNames = ['version', 'v', '0', '42'];
    const refused = refusedNames.map((n) => thrown(() => h.encodeEnvelope(header, { a: 1, [n]: 2 })));
    const kept = h.encodeEnvelope(header, { x0: 1, '01': 2, '-1': 3, vv: 4 });
    rule('encodeEnvelope refuses a field named like the version field or like an array index, and takes any other',
      refused.every((e) => e instanceof TypeError) && kept === '{"version":1,"x0":1,"01":2,"-1":3,"vv":4}',
      `${refused.map((e) => (e ? e.constructor.name : 'accepted')).join(' ')} ${kept}`);
  });
  await safe('what encodeEnvelope writes, parseEnvelope reads back', () => {
    const back = ['version', 'v'].map((vf) => {
      const text = h.encodeEnvelope({ versionField: vf, version: 1 }, { entries: { k: [1] } });
      return json(h.parseEnvelope(text, format(vf, 1, (e) => e.entries)));
    });
    rule('what encodeEnvelope writes, parseEnvelope reads back', back.every((b) => b === json({ state: 'read', body: { k: [1] } })), back.join(' '));
  });
  return rules;
}

console.log('\ncheck-store-envelope: 2. the helper\'s rules');
const helper = await import(pathToFileURL(join(APP, HELPER_FILE)).href);
const REAL_RULES = await helperRules(helper);
for (const [name, ok, detail] of REAL_RULES) check(`the helper: ${name}`, ok, detail);

const loader = mutantLoader({ root: APP, tag: 'store-envelope' });
const ruleNamed = (start) => REAL_RULES.map(([n]) => n).find((n) => n.startsWith(start));

/** [what the mutant does, the rule that must catch it (start of its name), [from, to] pairs in the helper]. */
const HELPER_MUTANTS = [
  ['the version check removed', 'only exactly',
    [["  if (envelope[format.versionField] !== format.version) return { state: 'unreadable', reason: 'version' };\n", '']]],
  ['the version read under the spelling "version" whatever the format declares', 'the version is read under',
    [['envelope[format.versionField] !== format.version', 'envelope.version !== format.version']]],
  ['another version accepted: a loose comparison takes the text "1"', 'only exactly',
    [['envelope[format.versionField] !== format.version', 'envelope[format.versionField] != format.version']]],
  ['another version accepted: the next version read too', 'only exactly',
    [['envelope[format.versionField] !== format.version)', 'envelope[format.versionField] !== format.version && envelope[format.versionField] !== format.version + 1)']]],
  ['a leading byte-order mark removed before the text is parsed', 'the stored text is parsed exactly as stored',
    [['parsed = JSON.parse(text);', "parsed = JSON.parse(text.replace(/^\\ufeff/, ''));"]]],
  ['the stored text trimmed before it is parsed', 'the stored text is parsed exactly as stored',
    [['parsed = JSON.parse(text);', 'parsed = JSON.parse(text.trim());']]],
  ['unreadable answered as absent: text that is not JSON', 'text that is not JSON',
    [["return { state: 'unreadable', reason: 'not-json' };", "return { state: 'absent' };"]]],
  ['unreadable answered as absent: another version', 'only exactly',
    [["return { state: 'unreadable', reason: 'version' };", "return { state: 'absent' };"]]],
  ['unreadable answered as absent: a failed read', 'readEnvelope: a failed read',
    [["return { state: 'unreadable', reason: 'storage' };", "return { state: 'absent' };"]]],
  ['the cleaning skipped: the parsed object handed back as the body', 'the cleaning receives',
    [['const body = format.clean(envelope);', 'const body = envelope as unknown as Body;']]],
  ['a refusal of the cleaning ignored', 'the cleaning receives',
    [["  if (body === null) return { state: 'unreadable', reason: 'shape' };\n", '']]],
  ['the plain-object check narrowed to null alone', 'JSON that is not a plain object',
    [["if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))", 'if (parsed === null)']]],
  ['a failed read no longer caught', 'readEnvelope: a failed read',
    [["  } catch {\n    return { state: 'unreadable', reason: 'storage' };", "  } catch (e) {\n    throw e;"]]],
  ['the written envelope with the version field last', 'encodeEnvelope: the version first',
    [['return JSON.stringify(out);', 'return JSON.stringify({ ...fields, [header.versionField]: header.version });']]],
  ['the written envelope with the fields sorted', 'encodeEnvelope: the version first',
    [['for (const name of Object.keys(fields))', 'for (const name of Object.keys(fields).sort())']]],
  ['the written envelope always spelled "version"', 'encodeEnvelope: the version first',
    [['{ [header.versionField]: header.version }', '{ version: header.version }']]],
  ['the writer\'s refusal of a version or index field removed', 'encodeEnvelope refuses',
    [["if (name === 'version' || name === 'v' || isIndexName(name)) {", 'if (false) {']]],
];

const helperMutantUrls = new Map();
for (const [what, ruleStart, pairs] of HELPER_MUTANTS) {
  const named = ruleNamed(ruleStart);
  let mod;
  try {
    mod = await loader.mutate(HELPER_FILE, pairs);
  } catch (e) {
    check(`the helper, mutant not built: ${what}`, false, e && e.message);
    continue;
  }
  helperMutantUrls.set(what, pathToFileURL(join(loader.dir, `m${loader.count}-stored-envelope.ts`)).href);
  const rows = await helperRules(mod);
  const broken = rows.find(([n]) => n === named);
  check(`the helper, mutant caught by the rule "${named}": ${what}`, named !== undefined && broken !== undefined && !broken[1],
    named === undefined ? `no rule starts with "${ruleStart}"` : `the rule passed: ${broken && broken[2]}`);
}

// ---------------------------------------------------------------------------
// 3. Mutants of the stores' use of the helper, caught by the record
// ---------------------------------------------------------------------------

console.log('\ncheck-store-envelope: 3. mutants of the stores\' use of the helper, caught by the record');
const storeDef = (name) => STORES.find((d) => d.name === name);

/** True when the trace of `def` with the module `mod` differs from the record; the first difference, or why not. */
async function differsFromRecord(def, mod) {
  try {
    const diff = firstDifference(RECORD[def.name], await traceStore(def, mod, RECORD[def.name]));
    return [diff !== '', diff === '' ? 'the trace is the recorded trace' : diff.slice(0, 400)];
  } catch (e) {
    return [false, `the trace threw: ${e && e.message}`];
  }
}

/** [store, kind of mutant, what it does, [from, to] pairs in the store's module]. */
const STORE_MUTANTS = [
  ['contacts', 'wrong spelling', 'the version read and written as "v"', [["versionField: 'version',", "versionField: 'v',"]]],
  ['handle (prepared registrations, spelled v)', 'wrong spelling', 'the version read and written as "version"', [["versionField: 'v',", "versionField: 'version',"]]],
  ['price alerts', 'another version', 'version 2 read and written', [["versionField: 'version',\n  version: 1,", "versionField: 'version',\n  version: 2,"]]],
  ['inheritance (the takeover scan)', 'another version', 'version 2 read and written', [["versionField: 'version',\n  version: 1,", "versionField: 'version',\n  version: 2,"]]],
  ['sessions', 'wrong key', 'the records read from the passkeys\' key', [['readStoreItem(store, SESSIONS_KEY), SESSIONS_FORMAT', 'readStoreItem(store, STORE_KEYS.passkeys.name), SESSIONS_FORMAT']]],
  ['passkeys', 'wrong key', 'the records read from the sessions\' key', [['readStoreItem(store, PASSKEYS_KEY), PASSKEYS_FORMAT', 'readStoreItem(store, STORE_KEYS.sessions.name), PASSKEYS_FORMAT']]],
  ['recovery records and recoveries in progress', 'wrong key', 'the recoveries in progress listed from the records\' key',
    [['const read = await readRawMap(store, RECOVERY_PROGRESS_KEY);', 'const read = await readRawMap(store, RECOVERY_RECORDS_KEY);']]],
  ['accounts', 'outcome handled as another', 'an unreadable list handled as no list', [["if (read.state === 'absent') return { state: 'empty' };", "if (read.state === 'absent' || read.state === 'unreadable') return { state: 'empty' };"]]],
  ['accounts', 'outcome handled as another', 'a failed read handled as a damaged list', [["read.reason === 'storage' ?", "read.reason === 'not-json' ?"]]],
  // The store's two reasons for a record it cannot read ('unreadable' and
  // 'damaged') are never told apart by any caller, so a mutant that swaps
  // them changes nothing the store answers; this one is seen.
  ['spending limits and their history', 'outcome handled as another', 'an unreadable record handled as no record',
    [["if (read.state === 'absent') return { ok: true, data: {} };", "if (read.state !== 'read') return { ok: true, data: {} };"]]],
  ['notes', 'outcome handled as another', 'an unreadable record handled as no record', [["if (read.state === 'unreadable') return { state: 'unreadable' };", "if (read.state === 'unreadable') return { state: 'empty' };"]]],
  ['pending transactions', 'outcome handled as another', 'an unreadable registry handled as an empty one that may be written', [["if (read.state === 'unreadable') return { records: [], readOnly: true };", "if (read.state === 'unreadable') return { records: [], readOnly: false };"]]],
  ['multisig accounts', 'outcome handled as another', 'an unreadable record not marked damaged', [["damaged: read.state === 'unreadable'", "damaged: read.state === 'absent'"]]],
  ['price alerts', 'cleaning skipped', 'the parsed object taken as the book', [['clean: cleanPriceAlertBook,', 'clean: (envelope) => envelope,']]],
];
for (const [name, kind, what, pairs] of STORE_MUTANTS) {
  const def = storeDef(name);
  let mod;
  try {
    if (def === undefined) throw new Error(`no traced store named "${name}"`);
    mod = await loader.mutate(def.rel, pairs);
  } catch (e) {
    check(`${name}: mutant not built (${kind}): ${what}`, false, e && e.message);
    continue;
  }
  const [caught, detail] = await differsFromRecord(def, mod);
  check(`${name}: mutant caught by the record (${kind}): ${what}`, caught, detail);
}

// The helper's own mutants, through stores of each spelling: what a store
// answers or writes changes, so the record catches them as well.
const THROUGH = [
  ['contacts', 'the version check removed'],
  ['contacts', 'a leading byte-order mark removed before the text is parsed'],
  ['handle (prepared registrations, spelled v)', 'the version read under the spelling "version" whatever the format declares'],
  ['sessions', 'unreadable answered as absent: text that is not JSON'],
  ['accounts', 'unreadable answered as absent: a failed read'],
  ['multisig accounts', 'the cleaning skipped: the parsed object handed back as the body'],
  ['notes', 'the written envelope with the version field last'],
  ['handle (prepared registrations, spelled v)', 'the written envelope always spelled "version"'],
];
let throughCount = 0;
for (const [name, mutantName] of THROUGH) {
  const def = storeDef(name);
  const url = helperMutantUrls.get(mutantName);
  let mod;
  try {
    if (def === undefined || url === undefined) throw new Error(`no store "${name}" or no built helper mutant "${mutantName}"`);
    throughCount += 1;
    const copy = writeModuleCopies({ root: APP, dir: loader.dir, prefix: `through${throughCount}`, rel: def.rel, links: { './stored-envelope.ts': url } });
    mod = await import(copy.url);
  } catch (e) {
    check(`${name}, with the helper mutant "${mutantName}": not built`, false, e && e.message);
    continue;
  }
  const [caught, detail] = await differsFromRecord(def, mod);
  check(`${name}, with the helper mutant "${mutantName}": caught by the record`, caught, detail);
}

// ---------------------------------------------------------------------------
// 4. What the helper loads and reaches
// ---------------------------------------------------------------------------

console.log('\ncheck-store-envelope: 4. what the helper loads and reaches');
const closureOf = (q) => q.importClosure(HELPER_FILE);
const closureClean = (c) => json(c.files) === json([HELPER_FILE]) && c.packages.length === 0 && c.dynamic.length === 0 && c.unresolved.length === 0;
{
  const c = closureOf(appSource);
  check('loading the helper loads no other file and no package (no React, key vault, storage or network client), and it loads nothing by import() or require()',
    closureClean(c), json(c));
  const overlays = [
    ['a value import of the storage seam', "import { readStoreItem } from './store-keys.ts';\nexport const moved = readStoreItem;\n"],
    ['a value import of the key vault', "import { readPhrase } from './storage.ts';\nexport const moved = readPhrase;\n"],
    ['a value import of React', "import { useState } from 'react';\nexport const moved = useState;\n"],
    ['a value import of the device storage package', "import AsyncStorage from '@react-native-async-storage/async-storage';\nexport const moved = AsyncStorage;\n"],
    ['a load by import()', "export const moved = () => import('react-native');\n"],
    ['a re-export of the storage seam', "export { readStoreItem } from './store-keys.ts';\n"],
  ];
  for (const [what, text] of overlays) {
    let caught = false;
    let detail = '';
    try {
      const q = appSource.withOverlay({ [HELPER_FILE]: `${readApp(HELPER_FILE)}\n${text}` });
      const got = closureOf(q);
      caught = !closureClean(got);
      detail = caught ? '' : json(got);
    } catch (e) {
      detail = `threw: ${e && e.message}`;
    }
    check(`mutant caught by the closure: the helper with ${what}`, caught, detail);
  }
}
// The same rule by following calls: nothing the helper runs reaches the
// storage, the key vault, React, a prompt, a signer or the network, nor any
// function of another file. The places it cannot follow are the store's own
// read and cleaning, which the store hands in.
for (const [name, ok, detail] of reachCheckRows(appSource, {
  label: 'the helper',
  rel: HELPER_FILE,
  forbidden: (n) => /(^|\.)(fetch|getItem|setItem|removeItem|multiGet|multiSet)$|XMLHttpRequest|WebSocket|AsyncStorage|SecureStore|readStoreItem|writeStoreItem|removeStoreItem|readSecureItem|writeSecureItem|readPhrase|requireLocalAuth|signWith|httpTransport|^use[A-Z]|createElement|console/.test(n),
  forbiddenFile: (f) => f !== HELPER_FILE,
  mutant: [
    { name: 'readStoreItem', from: './store-keys.ts', call: (n) => `${n}(null, 'x')` },
    { global: 'fetch', call: (n) => `${n}('https://example.invalid')` },
  ],
  expected: blindSpotList('store-envelope: stored-envelope.ts'),
  listName: '"store-envelope: stored-envelope.ts"',
})) check(name, ok, detail);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
